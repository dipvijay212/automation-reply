-- =============================================================================
-- Remaining admin modules:
--   * Trigger keyword tracking & safe retry of eligible failed message jobs
--   * Brand, catalog, automation defaults, WhatsApp channel & retention settings
--   * Live system health & cron inspection RPC
--   * Audit log recording helper & configurable retention purge
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Messages: matched trigger keyword & safe retry for eligible failed jobs
-- -----------------------------------------------------------------------------
alter table public.message_queue
  add column matched_keyword text,
  add constraint message_queue_matched_keyword_length check (
    matched_keyword is null or char_length(matched_keyword) <= 50
  );

comment on column public.message_queue.matched_keyword is
  'Normalized trigger keyword from the automation that matched the comment.';

create or replace function private.close_queue_job(
  p_job public.message_queue,
  p_status text,
  p_reason_code text,
  p_error text,
  p_message_id text default null,
  p_recipient_id text default null,
  p_details jsonb default null
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  update public.message_queue
  set status = p_status, reason_code = p_reason_code, last_error = left(p_error, 2000),
      meta_message_id = p_message_id, lease_expires_at = null, completed_at = now()
  where id = p_job.id;

  insert into public.message_logs
    (instagram_account_id, automation_id, message_queue_id, direction, message_type, counterpart_id,
     ig_object_id, message_text, status, error_code, error_message, details)
  values
    (p_job.instagram_account_id, p_job.automation_id, p_job.id, 'outbound', p_job.message_type,
     p_recipient_id, coalesce(p_message_id, p_job.comment_id), p_job.payload ->> 'text',
     case p_status when 'accepted' then 'sent' when 'cancelled' then 'skipped'
                   when 'expired' then 'skipped' else 'failed' end,
     case when p_status <> 'accepted' then p_reason_code end, left(p_error, 2000), p_details);

  if p_job.message_type = 'private_reply' then
    update public.webhook_events
    set status = case when p_status = 'accepted' then 'processed'
                      when p_status in ('cancelled', 'expired') then 'ignored' else 'failed' end,
        reason_code = p_reason_code,
        last_error = case when p_status = 'accepted' then 'Meta accepted the private reply'
                          else left(p_error, 2000) end
    where id = p_job.webhook_event_id;

    if p_status = 'accepted' and p_job.payload ->> 'public_reply_text' is not null then
      insert into public.message_queue
        (instagram_account_id, automation_id, product_id, affiliate_link_id, webhook_event_id,
         message_type, comment_id, matched_keyword, payload, idempotency_key, max_attempts, expires_at)
      values
        (p_job.instagram_account_id, p_job.automation_id, p_job.product_id, p_job.affiliate_link_id,
         p_job.webhook_event_id, 'comment_reply', p_job.comment_id, p_job.matched_keyword,
         jsonb_build_object('text', p_job.payload ->> 'public_reply_text'),
         'comment_reply:' || p_job.comment_id, p_job.max_attempts, now() + interval '1 day')
      on conflict do nothing;
    end if;
  elsif p_status <> 'accepted' then
    update public.webhook_events
    set last_error = left(case p_status
      when 'uncertain' then 'Meta accepted the private reply. It is not clear whether the public reply was posted: '
      else 'Meta accepted the private reply. The public reply was not posted: ' end || p_error, 2000)
    where id = p_job.webhook_event_id;
  end if;
end;
$$;

create or replace function public.queue_private_reply(
  p_event_id uuid,
  p_attempt integer,
  p_automation_id uuid,
  p_message_text text,
  p_public_reply_text text,
  p_expires_at timestamptz
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_event public.webhook_events;
  v_comment_id text;
  v_queue_id uuid;
  v_keyword text;
begin
  select * into v_event from public.webhook_events
  where id = p_event_id and status = 'queued' and attempts = p_attempt and locked_at is not null
  for update;
  if not found then
    return 'lost';
  end if;
  v_comment_id := v_event.payload #>> '{value,id}';

  if not private.comment_has_reply(v_comment_id) then
    select k into v_keyword
    from public.automations a,
         unnest(a.trigger_keywords) with ordinality as t(k, ord)
    where a.id = p_automation_id
      and private.keyword_matches(
        private.normalize_match_text(coalesce(v_event.payload #>> '{value,text}', '')),
        k,
        a.match_mode
      )
    order by ord
    limit 1;

    insert into public.message_queue
      (instagram_account_id, automation_id, product_id, affiliate_link_id, webhook_event_id,
       message_type, comment_id, matched_keyword, payload, idempotency_key, max_attempts, expires_at)
    values
      (v_event.instagram_account_id, p_automation_id,
       (select product_id from public.automations where id = p_automation_id),
       (select affiliate_link_id from public.automations where id = p_automation_id),
       v_event.id, 'private_reply', v_comment_id, v_keyword,
       jsonb_strip_nulls(
         jsonb_build_object('text', p_message_text, 'public_reply_text', p_public_reply_text)),
       'private_reply:' || v_comment_id, private.setting_int('messages.max_attempts', 3, 1, 10),
       p_expires_at)
    on conflict do nothing
    returning id into v_queue_id;
  end if;

  update public.webhook_events
  set status = case when v_queue_id is null then 'ignored' else 'processed' end,
      reason_code = case when v_queue_id is null then 'already_replied' else 'reply_queued' end,
      last_error = case when v_queue_id is null
        then 'This comment already has a private reply' else 'Private reply is waiting to be sent' end,
      processed_at = case when v_queue_id is not null then now() end,
      next_attempt_at = null, locked_at = null
  where id = v_event.id;
  return case when v_queue_id is null then 'duplicate' else 'queued' end;
end;
$$;

-- Safe retry for eligible failed jobs ONLY. Uncertain jobs must use review_message().
-- DK030: job is not failed (or not found).
-- DK031: blocked right now (detail = blocker code).
-- DK032: failure reason is permanently non-retryable.
create function public.retry_failed_message(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.message_queue;
  v_reason text;
begin
  if not private.is_admin() then
    raise exception 'permission denied: admin only' using errcode = '42501';
  end if;

  select * into v_job from public.message_queue
  where id = p_id and status = 'failed'
  for update;
  if not found then
    raise exception 'this message is not a failed job' using errcode = 'DK030';
  end if;

  if v_job.reason_code in (
    'reply_window_expired', 'comment_not_found', 'comment_not_eligible',
    'recipient_unavailable', 'handled_by_other_app', 'unsupported_message',
    'invalid_request', 'no_clear_answer', 'not_sent'
  ) then
    raise exception 'this failure is not eligible for retry'
      using errcode = 'DK032', detail = coalesce(v_job.reason_code, 'ineligible');
  end if;

  if v_job.attempts >= 10 then
    v_reason := 'too_many_attempts';
  else
    v_reason := private.queue_job_blocker(v_job);
  end if;

  if v_reason is null and exists (
    select 1 from public.instagram_accounts a
    where a.id = v_job.instagram_account_id
      and (not a.is_active or a.health = 'token_invalid'
           or a.token_expires_at is null or a.token_expires_at <= now())
  ) then
    v_reason := 'invalid_connection';
  end if;

  if v_reason is not null then
    raise exception 'it may not be sent any more' using errcode = 'DK031', detail = v_reason;
  end if;

  update public.message_queue
  set status = 'pending',
      reason_code = 'reply_queued',
      last_error = 'Queued for retry by admin',
      completed_at = null,
      lease_expires_at = null,
      next_attempt_at = now(),
      max_attempts = v_job.attempts + 1
  where id = p_id;

  if v_job.message_type = 'private_reply' and v_job.webhook_event_id is not null then
    update public.webhook_events
    set status = 'processed',
        reason_code = 'reply_queued',
        last_error = 'Private reply queued for retry by admin'
    where id = v_job.webhook_event_id;
  end if;

  insert into public.audit_logs
    (actor_id, actor_type, action, table_name, record_id, old_data, new_data)
  values (
    (select auth.uid()),
    'admin',
    'retry_job',
    'message_queue',
    p_id::text,
    jsonb_build_object('status', v_job.status, 'reason_code', v_job.reason_code, 'attempts', v_job.attempts),
    jsonb_build_object('status', 'pending', 'max_attempts', v_job.attempts + 1)
  );
end;
$$;

-- Record an audit entry when reviewing uncertain messages too.
create or replace function public.review_message(p_id uuid, p_outcome text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.message_queue;
  v_reason text;
begin
  if not private.is_admin() then
    raise exception 'permission denied: admin only' using errcode = '42501';
  end if;
  if p_outcome is null or p_outcome not in ('confirmed_sent', 'not_sent', 'send_again') then
    raise exception 'unknown outcome' using errcode = '22023';
  end if;
  select * into v_job from public.message_queue
  where id = p_id and status = 'uncertain'
  for update;
  if not found then
    raise exception 'this message is not waiting for review' using errcode = 'DK030';
  end if;

  if p_outcome = 'send_again' then
    v_reason := case when v_job.attempts >= 10 then 'too_many_attempts'
                     else private.queue_job_blocker(v_job) end;
    if v_reason is not null then
      raise exception 'it may not be sent any more' using errcode = 'DK031', detail = v_reason;
    end if;
  end if;

  update public.message_queue
  set review_outcome = p_outcome, reviewed_at = now(), reviewed_by = (select auth.uid()),
      status = case p_outcome when 'confirmed_sent' then 'accepted' when 'not_sent' then 'failed'
                              else 'pending' end,
      reason_code = case p_outcome when 'confirmed_sent' then 'confirmed_sent'
                                   when 'not_sent' then 'not_sent' else 'reply_queued' end,
      last_error = case p_outcome when 'not_sent' then 'The admin checked: it was not sent.' end,
      completed_at = case when p_outcome <> 'send_again' then now() end,
      next_attempt_at = now(),
      max_attempts = case when p_outcome = 'send_again' then v_job.attempts + 1 else max_attempts end
  where id = p_id;

  if v_job.message_type = 'private_reply' then
    update public.webhook_events
    set status = case p_outcome when 'not_sent' then 'failed' else 'processed' end,
        reason_code = case p_outcome when 'confirmed_sent' then 'confirmed_sent'
                                     when 'not_sent' then 'not_sent' else 'reply_queued' end,
        last_error = case p_outcome
          when 'confirmed_sent' then 'The admin checked: the private reply was sent'
          when 'not_sent' then 'The admin checked: the private reply was not sent'
          else 'Private reply is waiting to be sent again' end
    where id = v_job.webhook_event_id;
  end if;

  insert into public.audit_logs
    (actor_id, actor_type, action, table_name, record_id, old_data, new_data)
  values (
    (select auth.uid()),
    'admin',
    'review_job',
    'message_queue',
    p_id::text,
    jsonb_build_object('status', v_job.status, 'attempts', v_job.attempts),
    jsonb_build_object('outcome', p_outcome)
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. Settings: brand, catalog, automation defaults, WhatsApp & retention
-- -----------------------------------------------------------------------------
insert into public.settings (key, value, description) values
  ('brand.name', '"DealKhoj"'::jsonb, 'Public and admin brand name.'),
  ('brand.logo_url', '""'::jsonb, 'Optional HTTPS or relative URL for the brand logo.'),
  ('brand.tagline', '"Discover More. Spend Less."'::jsonb, 'Short brand tagline shown on public pages.'),
  ('catalog.default_currency', '"INR"'::jsonb, 'Default 3-letter ISO currency code for new products.'),
  ('catalog.price_verification_interval_days', '7'::jsonb, 'Days before a manual price check is flagged as needing re-verification.'),
  ('automations.default_keywords', '["LINK"]'::jsonb, 'Default trigger keywords pre-filled for new automations.'),
  ('automations.default_private_reply_template',
   to_jsonb(E'Hey! Thanks for your interest.\nProduct: {{product_name}}\nListed price: {{price}}\nShopping link: {{affiliate_url}}\n{{affiliate_disclosure}}'::text),
   'Default private DM reply template pre-filled for new automations.'),
  ('automations.default_affiliate_disclosure', '"Affiliate link — we may earn a commission."'::jsonb, 'Default disclosure text for templates and manual sharing.'),
  ('whatsapp.channel_url', '""'::jsonb, 'Optional WhatsApp Channel or community URL for manual sharing.'),
  ('audit.retention_days', '365'::jsonb, 'Days to keep audit log entries before scheduled or manual cleanup.')
on conflict (key) do nothing;

create function private.guard_admin_settings()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_text text;
  v_num integer;
begin
  if new.key = 'brand.name' then
    if jsonb_typeof(new.value) <> 'string' or char_length(btrim(new.value #>> '{}')) not between 1 and 80 then
      raise exception 'brand.name must be 1 to 80 characters' using errcode = 'check_violation';
    end if;
  elsif new.key = 'brand.tagline' then
    if jsonb_typeof(new.value) <> 'string' or char_length(new.value #>> '{}') > 200 then
      raise exception 'brand.tagline must be at most 200 characters' using errcode = 'check_violation';
    end if;
  elsif new.key in ('brand.logo_url', 'whatsapp.channel_url') then
    if jsonb_typeof(new.value) <> 'string' then
      raise exception '% must be text', new.key using errcode = 'check_violation';
    end if;
    v_text := btrim(new.value #>> '{}');
    if v_text <> '' and char_length(v_text) > 500 then
      raise exception '% is too long', new.key using errcode = 'check_violation';
    end if;
    if v_text <> '' and new.key = 'brand.logo_url' and v_text !~ '^(https://|/)' then
      raise exception 'brand.logo_url must start with https:// or /' using errcode = 'check_violation';
    end if;
    if v_text <> '' and new.key = 'whatsapp.channel_url' and v_text !~ '^https://' then
      raise exception 'whatsapp.channel_url must start with https://' using errcode = 'check_violation';
    end if;
  elsif new.key = 'catalog.default_currency' then
    if jsonb_typeof(new.value) <> 'string' or (new.value #>> '{}') !~ '^[A-Z]{3}$' then
      raise exception 'catalog.default_currency must be a 3-letter uppercase code' using errcode = 'check_violation';
    end if;
  elsif new.key = 'catalog.price_verification_interval_days' then
    if jsonb_typeof(new.value) <> 'number' or (new.value #>> '{}') !~ '^[0-9]+$' then
      raise exception 'catalog.price_verification_interval_days must be a whole number' using errcode = 'check_violation';
    end if;
    v_num := (new.value #>> '{}')::integer;
    if v_num not between 1 and 365 then
      raise exception 'catalog.price_verification_interval_days must be between 1 and 365' using errcode = 'check_violation';
    end if;
  elsif new.key = 'automations.default_keywords' then
    if jsonb_typeof(new.value) <> 'array' or jsonb_array_length(new.value) not between 1 and 25 then
      raise exception 'automations.default_keywords must be 1 to 25 keywords' using errcode = 'check_violation';
    end if;
  elsif new.key = 'automations.default_private_reply_template' then
    if jsonb_typeof(new.value) <> 'string' or char_length(btrim(new.value #>> '{}')) not between 1 and 1000 then
      raise exception 'automations.default_private_reply_template must be 1 to 1000 characters' using errcode = 'check_violation';
    end if;
  elsif new.key = 'automations.default_affiliate_disclosure' then
    if jsonb_typeof(new.value) <> 'string' or char_length(btrim(new.value #>> '{}')) not between 1 and 250 then
      raise exception 'automations.default_affiliate_disclosure must be 1 to 250 characters' using errcode = 'check_violation';
    end if;
  elsif new.key in ('webhooks.retention_days', 'messages.retention_days', 'audit.retention_days') then
    if jsonb_typeof(new.value) <> 'number' or (new.value #>> '{}') !~ '^[0-9]+$' then
      raise exception '% must be a whole number', new.key using errcode = 'check_violation';
    end if;
    v_num := (new.value #>> '{}')::integer;
    if (new.key = 'webhooks.retention_days' and v_num not between 2 and 3650)
      or (new.key = 'messages.retention_days' and v_num not between 14 and 3650)
      or (new.key = 'audit.retention_days' and v_num not between 30 and 3650) then
      raise exception '% is out of allowed retention bounds', new.key using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.guard_admin_settings() from public, anon, authenticated;
create trigger guard_admin_settings
  before insert or update on public.settings
  for each row execute function private.guard_admin_settings();

-- Public brand config (safe subset of settings for public header/footer/home).
create function public.get_brand_config()
returns table (brand_name text, brand_logo_url text, tagline text)
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce((select nullif(value #>> '{}', '') from public.settings where key = 'brand.name'), 'DealKhoj'),
    coalesce((select nullif(value #>> '{}', '') from public.settings where key = 'brand.logo_url'), ''),
    coalesce((select nullif(value #>> '{}', '') from public.settings where key = 'brand.tagline'), 'Discover More. Spend Less.');
$$;

-- -----------------------------------------------------------------------------
-- 3. Audit log helper for explicit server-side admin actions
-- -----------------------------------------------------------------------------
create function public.record_admin_audit(
  p_action text,
  p_table_name text default null,
  p_record_id text default null,
  p_old_data jsonb default null,
  p_new_data jsonb default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'permission denied: admin only' using errcode = '42501';
  end if;
  if p_action is null or p_action !~ '^[a-z_]+(\.[a-z_]+)?$' or char_length(p_action) > 100 then
    raise exception 'invalid audit action' using errcode = '22023';
  end if;

  insert into public.audit_logs
    (actor_id, actor_type, action, table_name, record_id, old_data, new_data)
  values (
    (select auth.uid()),
    'admin',
    p_action,
    left(p_table_name, 100),
    left(p_record_id, 200),
    p_old_data,
    p_new_data
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Retention preview & configurable purge
-- -----------------------------------------------------------------------------
create or replace function private.run_cleanup()
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_msg_before timestamptz :=
    now() - make_interval(days => private.setting_int('messages.retention_days', 90, 14, 3650));
  v_audit_before timestamptz :=
    now() - make_interval(days => private.setting_int('audit.retention_days', 365, 30, 3650));
begin
  perform public.purge_webhook_events();
  delete from public.message_logs where created_at < v_msg_before;
  delete from public.message_queue where completed_at < v_msg_before and status <> 'uncertain';
  delete from public.instagram_test_replies t
  where t.created_at < v_msg_before
    and t.id not in (
      select distinct on (r.instagram_account_id) r.id
      from public.instagram_test_replies r
      where r.status = 'sent'
      order by r.instagram_account_id, r.updated_at desc
    );
  delete from public.audit_logs where created_at < v_audit_before;
  delete from public.edge_function_calls where day < current_date - 400;
  if to_regclass('cron.job_run_details') is not null then
    execute 'delete from cron.job_run_details where end_time < now() - interval ''3 days''';
  end if;
end;
$$;

create function public.get_retention_preview()
returns table (
  webhooks_retention_days integer,
  messages_retention_days integer,
  audit_retention_days integer,
  expired_webhook_events bigint,
  expired_message_logs bigint,
  expired_message_jobs bigint,
  expired_audit_logs bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_wh_days integer := private.setting_int('webhooks.retention_days', 30, 2, 3650);
  v_msg_days integer := private.setting_int('messages.retention_days', 90, 14, 3650);
  v_aud_days integer := private.setting_int('audit.retention_days', 365, 30, 3650);
begin
  if not private.is_admin() then
    raise exception 'permission denied: admin only' using errcode = '42501';
  end if;

  return query select
    v_wh_days,
    v_msg_days,
    v_aud_days,
    (select count(*) from public.webhook_events
      where last_delivered_at < now() - make_interval(days => v_wh_days)),
    (select count(*) from public.message_logs
      where created_at < now() - make_interval(days => v_msg_days)),
    (select count(*) from public.message_queue
      where completed_at < now() - make_interval(days => v_msg_days) and status <> 'uncertain'),
    (select count(*) from public.audit_logs
      where created_at < now() - make_interval(days => v_aud_days));
end;
$$;

create function public.purge_expired_event_data()
returns table (
  webhook_events_deleted bigint,
  message_logs_deleted bigint,
  message_jobs_deleted bigint,
  audit_logs_deleted bigint
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wh_days integer := private.setting_int('webhooks.retention_days', 30, 2, 3650);
  v_msg_days integer := private.setting_int('messages.retention_days', 90, 14, 3650);
  v_aud_days integer := private.setting_int('audit.retention_days', 365, 30, 3650);
  v_wh_before timestamptz := now() - make_interval(days => v_wh_days);
  v_msg_before timestamptz := now() - make_interval(days => v_msg_days);
  v_aud_before timestamptz := now() - make_interval(days => v_aud_days);
  v_wh bigint := 0;
  v_logs bigint := 0;
  v_jobs bigint := 0;
  v_audit bigint := 0;
begin
  if not private.is_admin() then
    raise exception 'permission denied: admin only' using errcode = '42501';
  end if;

  delete from public.webhook_events where last_delivered_at < v_wh_before;
  get diagnostics v_wh = row_count;

  delete from public.message_logs where created_at < v_msg_before;
  get diagnostics v_logs = row_count;

  delete from public.message_queue where completed_at < v_msg_before and status <> 'uncertain';
  get diagnostics v_jobs = row_count;

  delete from public.instagram_test_replies t
  where t.created_at < v_msg_before
    and t.id not in (
      select distinct on (r.instagram_account_id) r.id
      from public.instagram_test_replies r
      where r.status = 'sent'
      order by r.instagram_account_id, r.updated_at desc
    );

  delete from public.audit_logs where created_at < v_aud_before;
  get diagnostics v_audit = row_count;

  insert into public.audit_logs
    (actor_id, actor_type, action, table_name, record_id, new_data)
  values (
    (select auth.uid()),
    'admin',
    'purge_events',
    'webhook_events',
    null,
    jsonb_build_object(
      'webhook_events_deleted', v_wh,
      'message_logs_deleted', v_logs,
      'message_jobs_deleted', v_jobs,
      'audit_logs_deleted', v_audit
    )
  );

  return query select v_wh, v_logs, v_jobs, v_audit;
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Live System Health check (database, queue, cron, worker, rate-limits)
-- -----------------------------------------------------------------------------
create function public.get_system_health_details()
returns table (
  pending_jobs bigint,
  processing_jobs bigint,
  stuck_jobs bigint,
  stuck_events bigint,
  failed_jobs bigint,
  failed_jobs_24h bigint,
  uncertain_jobs bigint,
  last_worker_success_at timestamptz,
  last_webhook_at timestamptz,
  last_successful_webhook_at timestamptz,
  recent_webhook_failures_24h bigint,
  last_rate_limit_at timestamptz,
  last_rate_limit_error text,
  last_api_error_at timestamptz,
  last_api_error text,
  cron_available boolean,
  cron_jobs jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cron_available boolean := to_regclass('cron.job') is not null;
  v_cron_jobs jsonb := '[]'::jsonb;
  v_has_runs boolean := to_regclass('cron.job_run_details') is not null;
begin
  if not private.is_admin() then
    raise exception 'permission denied: admin only' using errcode = '42501';
  end if;

  if v_cron_available then
    begin
      if v_has_runs then
        execute $q$
          select coalesce(jsonb_agg(jsonb_build_object(
            'jobname', j.jobname,
            'schedule', j.schedule,
            'last_run_at', d.end_time,
            'last_status', d.status
          ) order by j.jobname), '[]'::jsonb)
          from cron.job j
          left join lateral (
            select r.end_time, r.status
            from cron.job_run_details r
            where r.jobid = j.jobid
            order by r.end_time desc nulls last
            limit 1
          ) d on true
        $q$ into v_cron_jobs;
      else
        execute $q$
          select coalesce(jsonb_agg(jsonb_build_object(
            'jobname', j.jobname,
            'schedule', j.schedule,
            'last_run_at', null,
            'last_status', null
          ) order by j.jobname), '[]'::jsonb)
          from cron.job j
        $q$ into v_cron_jobs;
      end if;
    exception
      when insufficient_privilege then
        v_cron_available := false;
        v_cron_jobs := '[]'::jsonb;
    end;
  end if;

  return query select
    (select count(*) from public.message_queue where status = 'pending'),
    (select count(*) from public.message_queue where status = 'processing'),
    (select count(*) from public.message_queue where status = 'pending' and next_attempt_at < now() - interval '10 minutes'),
    (select count(*) from public.webhook_events where status = 'queued' and next_attempt_at < now() - interval '10 minutes'),
    (select count(*) from public.message_queue where status = 'failed'),
    (select count(*) from public.message_queue where status = 'failed' and completed_at >= now() - interval '24 hours'),
    (select count(*) from public.message_queue where status = 'uncertain'),
    (select max(ts) from (
      select max(completed_at) as ts from public.message_queue where status = 'accepted' and meta_message_id is not null
      union all
      select max(created_at) as ts from public.message_logs where direction = 'outbound' and status = 'sent'
    ) w),
    (select max(received_at) from public.webhook_events where signature_valid),
    (select max(received_at) from public.webhook_events where signature_valid and status in ('received', 'queued', 'processed')),
    (select count(*) from public.webhook_events where status = 'failed' and received_at >= now() - interval '24 hours'),
    (select max(created_at) from public.message_logs where error_code in ('rate_limited', 'blocked_by_meta')),
    (select error_message from public.message_logs where error_code in ('rate_limited', 'blocked_by_meta') order by created_at desc limit 1),
    (select max(created_at) from public.message_logs where status = 'failed'),
    (select error_message from public.message_logs where status = 'failed' order by created_at desc limit 1),
    v_cron_available,
    v_cron_jobs;
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. Function privileges
-- -----------------------------------------------------------------------------
do $$
declare
  fn regprocedure;
begin
  revoke all on function public.get_brand_config() from public;
  grant execute on function public.get_brand_config() to anon, authenticated, service_role;

  foreach fn in array array[
    'public.retry_failed_message(uuid)',
    'public.review_message(uuid, text)',
    'public.record_admin_audit(text, text, text, jsonb, jsonb)',
    'public.get_retention_preview()',
    'public.purge_expired_event_data()',
    'public.get_system_health_details()'
  ]::regprocedure[]
  loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated, service_role', fn);
  end loop;
end;
$$;
