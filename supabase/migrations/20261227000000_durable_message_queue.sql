-- =============================================================================
-- Durable message queue
--
-- message_queue becomes the job table: what is sent, for which product and
-- link, until when, and who holds it. Only PostgreSQL and Edge Functions.
--
--   pending     waiting for its next attempt
--   processing  leased to one worker until lease_expires_at
--   accepted    Meta accepted it and returned an ID, or the admin confirmed it
--   failed      not sent, and won't be
--   expired     Meta's reply deadline passed before it could be sent
--   cancelled   no longer allowed (paused, inactive, not approved)
--   uncertain   it may have been sent. Waits for the admin, never resent by itself
-- =============================================================================
alter table public.message_queue
  drop constraint message_queue_status_valid,
  drop constraint message_queue_sent_has_id,
  drop constraint message_queue_message_type_valid,
  drop constraint message_queue_public_reply_length,
  drop constraint message_queue_message_text_length;
drop index public.message_queue_ready_idx;
drop index public.message_queue_stale_idx;

alter table public.message_queue rename column recipient_id to comment_id;
alter table public.message_queue rename column scheduled_at to next_attempt_at;
alter table public.message_queue rename column locked_at to lease_expires_at;
alter table public.message_queue rename column sent_at to completed_at;
alter table public.message_queue
  add column product_id uuid references public.products (id) on delete set null,
  add column affiliate_link_id uuid references public.affiliate_links (id) on delete set null,
  add column payload jsonb,
  add column send_attempt integer,
  add column review_outcome text,
  add column reviewed_at timestamptz,
  add column reviewed_by uuid references public.profiles (id) on delete set null;

update public.message_queue q
set payload = jsonb_strip_nulls(
      jsonb_build_object('text', q.message_text, 'public_reply_text', q.public_reply_text)),
    send_attempt = case when q.send_started_at >= q.lease_expires_at then q.attempts end,
    lease_expires_at = q.lease_expires_at + interval '5 minutes',
    status = case q.status when 'queued' then 'pending' when 'sent' then 'accepted'
                           when 'unknown' then 'uncertain' else q.status end,
    completed_at = case when q.status in ('queued', 'processing') then null
                        else coalesce(q.completed_at, q.updated_at) end;
update public.message_queue q
set product_id = a.product_id, affiliate_link_id = a.affiliate_link_id
from public.automations a where a.id = q.automation_id;

alter table public.message_queue
  drop column message_text,
  drop column public_reply_text,
  alter column payload set not null,
  alter column status set default 'pending',
  add constraint message_queue_message_type_valid check (
    message_type in ('private_reply', 'comment_reply')
  ),
  add constraint message_queue_payload_valid check (
    jsonb_typeof(payload) = 'object'
    and coalesce(char_length(payload ->> 'text'), 0) between 1 and 2200
    and (payload ->> 'public_reply_text' is null
      or (message_type = 'private_reply'
        and char_length(payload ->> 'public_reply_text') between 1 and 2200))
  ),
  add constraint message_queue_status_valid check (
    status in ('pending', 'processing', 'accepted', 'failed', 'expired', 'cancelled', 'uncertain')
  ),
  add constraint message_queue_review_outcome_valid check (
    review_outcome in ('confirmed_sent', 'not_sent', 'send_again')
  ),
  -- Never "accepted" on a guess.
  add constraint message_queue_accepted_has_proof check (
    status <> 'accepted' or meta_message_id is not null
    -- Not "=": a check that is null counts as passed.
    or review_outcome is not distinct from 'confirmed_sent'
  ),
  add constraint message_queue_lease check (status <> 'processing' or lease_expires_at is not null),
  add constraint message_queue_completed check (
    (completed_at is null) = (status in ('pending', 'processing'))
  );

create index message_queue_open_idx on public.message_queue (next_attempt_at)
  where status in ('pending', 'processing');
create index message_queue_created_idx on public.message_queue (created_at desc);
create index message_queue_product_idx on public.message_queue (product_id);
create index message_queue_link_idx on public.message_queue (affiliate_link_id);

comment on table public.message_queue is 'Jobs: replies to send to Meta. Written by service-role functions; the admin reads, reviews and deletes.';
comment on column public.message_queue.comment_id is 'The Instagram comment that is answered.';
comment on column public.message_queue.payload is '{text, public_reply_text}. The public reply is queued once Meta has accepted the private one.';
comment on column public.message_queue.lease_expires_at is 'Until then one worker owns the job. After that another may take it, unless the call to Meta had started.';
comment on column public.message_queue.send_attempt is 'The attempt in which the call to Meta started. Equal to attempts: it may have been sent.';
comment on column public.message_queue.completed_at is 'When the job reached a final status.';
comment on column public.message_queue.idempotency_key is 'Prevents queueing the same reply twice, e.g. private_reply:<comment_id>.';

-- -----------------------------------------------------------------------------
-- Settings
-- -----------------------------------------------------------------------------
insert into public.settings (key, value, description) values
  ('messages.private_replies_per_hour', '700'::jsonb,
   'Stop at this many private replies an hour. Meta allows 750 per account for posts and reels (developers.facebook.com/docs/instagram-platform/overview, checked 17 December 2026).'),
  ('messages.usage_pause_percent', '90'::jsonb,
   'Pause when Meta reports this much of a rate limit as used. Our own margin, not a Meta figure.'),
  ('platform.edge_invocations_per_month', '500000'::jsonb,
   'Edge Function calls included in the Supabase plan. Free plan: 500,000 (supabase.com/pricing, checked 17 December 2026). Only used for the warning on System Health.')
on conflict (key) do nothing;
update public.settings
set description = 'Main switch. Off pauses everything: no comment is answered and waiting replies are cancelled.'
where key = 'automations.enabled';

-- A whole number within bounds. Anything else falls back to the default.
create function private.setting_int(p_key text, p_default integer, p_min integer, p_max integer)
returns integer
language sql
stable
set search_path = ''
as $$
  select least(greatest(coalesce((
    select case when value #>> '{}' ~ '^[0-9]{1,9}$' then (value #>> '{}')::integer end
    from public.settings where key = p_key
  ), p_default), p_min), p_max);
$$;

-- -----------------------------------------------------------------------------
-- What may be sent
-- -----------------------------------------------------------------------------
create or replace function private.queue_job_blocker(p_job public.message_queue)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when p_job.expires_at <= now() then 'reply_window_expired'
    when not exists (
      select 1 from public.settings g
      where g.key = 'automations.enabled' and g.value = 'true'::jsonb
    ) then 'automations_off'
    when not exists (
      select 1 from public.instagram_accounts a
      where a.id = p_job.instagram_account_id and a.is_active
    ) then 'disconnected'
    -- The automation was paused or deleted after it queued this.
    when p_job.webhook_event_id is not null and p_job.automation_id is null then 'automation_inactive'
    when exists (
      select 1 from public.automations x where x.id = p_job.automation_id and not x.is_enabled
    ) then 'automation_inactive'
    when p_job.webhook_event_id is not null and p_job.product_id is null then 'product_inactive'
    when exists (
      select 1 from public.products p
      where p.id = p_job.product_id and (not p.is_active or p.archived_at is not null)
    ) then 'product_inactive'
    when p_job.webhook_event_id is not null and p_job.affiliate_link_id is null then 'dm_not_approved'
    -- The job's own link, also when the automation uses another one by now.
    when p_job.affiliate_link_id is not null
      and not private.affiliate_link_allowed(p_job.affiliate_link_id, 'instagram_dm')
      then 'dm_not_approved'
    when private.queue_job_blocked(p_job.automation_id, p_job.message_type, p_job.payload ->> 'text')
      then 'dm_not_approved'
  end;
$$;

-- Free to be taken: due, and no other worker's. A job whose call to Meta had
-- started is never free again.
create function private.message_is_free(p_job public.message_queue)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_job.attempts < p_job.max_attempts and case p_job.status
    when 'pending' then p_job.next_attempt_at <= now()
    when 'processing' then p_job.lease_expires_at <= now()
      and p_job.send_attempt is distinct from p_job.attempts
    else false
  end;
$$;

-- Rate limits: what Meta reported, and the hourly limit for private replies.
-- Meta documents no figure for public replies, so only its reports count there.
create function private.sending_open(p_account_id uuid, p_message_type text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.instagram_accounts a
    where a.id = p_account_id and a.is_active
      and (a.sending_paused_until is null or a.sending_paused_until <= now())
  ) and (p_message_type <> 'private_reply' or (
    select count(*) from public.message_queue r
    where r.instagram_account_id = p_account_id and r.message_type = 'private_reply'
      and r.send_started_at > now() - interval '1 hour'
  ) < private.setting_int('messages.private_replies_per_hour', 700, 0, 1000000));
$$;

-- -----------------------------------------------------------------------------
-- Ending jobs
-- -----------------------------------------------------------------------------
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
         message_type, comment_id, payload, idempotency_key, max_attempts, expires_at)
      values
        (p_job.instagram_account_id, p_job.automation_id, p_job.product_id, p_job.affiliate_link_id,
         p_job.webhook_event_id, 'comment_reply', p_job.comment_id,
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

create or replace function private.cancel_queue_job(p_job public.message_queue, p_reason_code text)
returns void
language sql
set search_path = ''
as $$
  select private.close_queue_job(
    p_job,
    case p_reason_code when 'reply_window_expired' then 'expired' else 'cancelled' end,
    p_reason_code,
    case p_reason_code
      when 'reply_window_expired' then 'It is too late to send this reply.'
      when 'automations_off' then 'Automations were switched off before it was sent.'
      when 'automation_inactive' then 'The automation was paused or deleted before it was sent.'
      when 'product_inactive' then 'The product became inactive before it was sent.'
      when 'disconnected' then 'Instagram was disconnected before it was sent.'
      else 'Affiliate link is not approved for this channel.'
    end
  );
$$;

-- Cancels waiting jobs. One that a worker holds is checked again by
-- begin_message_send(), right before the call to Meta.
create function private.cancel_pending_jobs(
  p_reason_code text,
  p_account_id uuid default null,
  p_automation_id uuid default null,
  p_product_id uuid default null,
  p_link_id uuid default null
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_job public.message_queue;
begin
  for v_job in
    select * from public.message_queue q
    where q.status = 'pending'
      and (p_account_id is null or q.instagram_account_id = p_account_id)
      and (p_automation_id is null or q.automation_id = p_automation_id)
      and (p_product_id is null or q.product_id = p_product_id)
      and (p_link_id is null or q.affiliate_link_id = p_link_id)
    order by q.id
    for update
  loop
    perform private.cancel_queue_job(v_job, p_reason_code);
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- Cancel at once when something becomes inactive. SECURITY DEFINER: the admin
-- changes these rows, but may not change jobs.
-- -----------------------------------------------------------------------------
create function private.cancel_jobs_of_automation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.cancel_pending_jobs('automation_inactive', p_automation_id => old.id);
  return case tg_op when 'DELETE' then old else new end;
end;
$$;
create trigger cancel_jobs_when_paused
  after update of is_enabled on public.automations
  for each row when (old.is_enabled and not new.is_enabled)
  execute function private.cancel_jobs_of_automation();
create trigger cancel_jobs_when_deleted
  before delete on public.automations
  for each row execute function private.cancel_jobs_of_automation();

create function private.cancel_jobs_of_product()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.cancel_pending_jobs('product_inactive', p_product_id => new.id);
  return null;
end;
$$;
create trigger cancel_jobs_when_inactive
  after update of is_active, archived_at on public.products
  for each row when (not new.is_active or new.archived_at is not null)
  execute function private.cancel_jobs_of_product();

create function private.cancel_jobs_of_link()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.affiliate_link_allowed(new.id, 'instagram_dm') then
    perform private.cancel_pending_jobs('dm_not_approved', p_link_id => new.id);
  end if;
  return null;
end;
$$;
create trigger cancel_jobs_when_not_allowed
  after update of is_active, verification_status, allowed_channels on public.affiliate_links
  for each row execute function private.cancel_jobs_of_link();

-- The main switch
create or replace function private.cancel_queued_webhook_events()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.webhook_events
  set status = 'ignored', reason_code = 'automations_off',
      last_error = 'Automations were switched off first', next_attempt_at = null, locked_at = null
  where status = 'queued';
  perform private.cancel_pending_jobs('automations_off');
  return null;
end;
$$;

create or replace function public.disconnect_instagram()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_id uuid;
begin
  select coalesce(array_agg(id), '{}') into v_ids from public.instagram_accounts where is_active;

  delete from private.instagram_tokens;
  delete from private.instagram_oauth_states;

  update public.instagram_accounts
  set is_active = false, disconnected_at = now(), token_expires_at = null, permissions = '{}',
      webhook_fields = '{}', webhook_subscribed_at = null, health = 'ok', health_error = null,
      permission_error = null, sending_paused_until = null
  where id = any (v_ids);

  foreach v_id in array v_ids loop
    perform private.cancel_pending_jobs('disconnected', p_account_id => v_id);
  end loop;

  update public.settings set value = 'false'::jsonb
  where key = 'automations.enabled' and value <> 'false'::jsonb;

  return cardinality(v_ids) > 0;
end;
$$;

-- -----------------------------------------------------------------------------
-- Queueing
-- -----------------------------------------------------------------------------
create or replace function private.comment_has_reply(p_comment_id text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.message_queue q
    where q.message_type = 'private_reply' and q.comment_id = p_comment_id
  ) or exists (
    -- 'failed' means that Meta refused the test reply, so nothing was sent.
    select 1 from public.instagram_test_replies t
    where t.comment_id = p_comment_id and t.status <> 'failed'
  );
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
begin
  select * into v_event from public.webhook_events
  where id = p_event_id and status = 'queued' and attempts = p_attempt and locked_at is not null
  for update;
  if not found then
    return 'lost';
  end if;
  v_comment_id := v_event.payload #>> '{value,id}';

  if not private.comment_has_reply(v_comment_id) then
    insert into public.message_queue
      (instagram_account_id, automation_id, product_id, affiliate_link_id, webhook_event_id,
       message_type, comment_id, payload, idempotency_key, max_attempts, expires_at)
    values
      (v_event.instagram_account_id, p_automation_id,
       (select product_id from public.automations where id = p_automation_id),
       (select affiliate_link_id from public.automations where id = p_automation_id),
       v_event.id, 'private_reply', v_comment_id,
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

-- -----------------------------------------------------------------------------
-- Worker functions
-- -----------------------------------------------------------------------------
drop function public.claim_message_queue_batch(integer, interval);

-- Closes jobs nobody may send: outcome lost, out of attempts, too late or no
-- longer allowed. Runs before every claim and from Cron.
create function private.sweep_message_queue()
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_job public.message_queue;
  v_reason text;
begin
  for v_job in
    select * from public.message_queue c
    where c.status in ('pending', 'processing')
      and case c.status when 'pending' then c.next_attempt_at else c.lease_expires_at end <= now()
    order by c.next_attempt_at
    limit 200
    for update skip locked
  loop
    if v_job.status = 'processing' and v_job.send_attempt = v_job.attempts then
      perform private.close_queue_job(v_job, 'uncertain', 'no_clear_answer',
        'The worker stopped during the call to Meta, so it may have been sent. It will not be sent again by itself.');
    elsif v_job.attempts >= v_job.max_attempts then
      perform private.close_queue_job(v_job, 'failed', 'too_many_attempts', 'Gave up after the last attempt.');
    else
      v_reason := private.queue_job_blocker(v_job);
      if v_reason is not null then
        perform private.cancel_queue_job(v_job, v_reason);
      end if;
    end if;
  end loop;
end;
$$;

-- Leases due jobs to one worker. FOR UPDATE SKIP LOCKED: parallel workers never
-- get the same one. `attempts` identifies the lease; pass it to the next two.
create function public.claim_message_jobs(
  p_limit integer default 1,
  p_lease interval default interval '2 minutes'
)
returns setof public.message_queue
language plpgsql
set search_path = ''
as $$
begin
  perform private.sweep_message_queue();
  return query
  update public.message_queue q
  set status = 'processing', lease_expires_at = now() + p_lease, attempts = q.attempts + 1
  where q.id in (
    select c.id
    from public.message_queue c
    where c.status in ('pending', 'processing')
      and private.message_is_free(c)
      and private.sending_open(c.instagram_account_id, c.message_type)
      and private.queue_job_blocker(c) is null
    order by c.next_attempt_at
    limit least(greatest(coalesce(p_limit, 1), 1), 100)
    for update of c skip locked
  )
  returning q.*;
end;
$$;

-- Call right before the request to Meta, and only send when it returns true.
create or replace function public.begin_message_send(p_id uuid, p_attempt integer)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_job public.message_queue;
  v_reason text;
begin
  select * into v_job from public.message_queue
  where id = p_id and status = 'processing' and attempts = p_attempt
    and lease_expires_at > now() and send_attempt is distinct from p_attempt
  for update;
  if not found then
    return false;
  end if;
  v_reason := private.queue_job_blocker(v_job);
  if v_reason is not null then
    perform private.cancel_queue_job(v_job, v_reason);
    return false;
  end if;
  update public.message_queue
  set send_started_at = now(), send_attempt = p_attempt
  where id = p_id;
  return true;
end;
$$;

-- Records one attempt. With p_retry_at the job waits for another one, unless it
-- was the last (failed) or the next would be too late (expired).
-- Returns the new status, or null when the lease is no longer this worker's.
create or replace function public.finish_message(
  p_id uuid,
  p_attempt integer,
  p_status text,
  p_reason_code text,
  p_error text default null,
  p_retry_at timestamptz default null,
  p_message_id text default null,
  p_recipient_id text default null,
  p_details jsonb default null,
  p_pause_until timestamptz default null
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_job public.message_queue;
  v_status text := p_status;
  v_reason text := p_reason_code;
  v_pause timestamptz := p_pause_until;
begin
  if p_status not in ('accepted', 'failed', 'expired', 'uncertain') then
    raise exception 'invalid result';
  end if;
  select * into v_job from public.message_queue
  where id = p_id and status = 'processing' and attempts = p_attempt
  for update;
  if not found then
    return null;
  end if;

  -- Meta's usage headers: slow down before the limit is reached.
  if v_pause is null and (p_details #>> '{response,used_percent}')::numeric
    >= private.setting_int('messages.usage_pause_percent', 90, 1, 100) then
    v_pause := now() + interval '5 minutes';
  end if;
  if v_pause is not null then
    update public.instagram_accounts
    set sending_paused_until = greatest(sending_paused_until, v_pause)
    where id = v_job.instagram_account_id;
  end if;

  if p_status = 'failed' and p_retry_at is not null and v_job.attempts < v_job.max_attempts then
    if v_job.expires_at is null or p_retry_at < v_job.expires_at then
      update public.message_queue
      set status = 'pending', next_attempt_at = p_retry_at, lease_expires_at = null,
          reason_code = p_reason_code, last_error = left(p_error, 2000)
      where id = p_id;
      insert into public.message_logs
        (instagram_account_id, automation_id, message_queue_id, direction, message_type, ig_object_id,
         status, error_code, error_message, details)
      values
        (v_job.instagram_account_id, v_job.automation_id, v_job.id, 'outbound', v_job.message_type,
         v_job.comment_id, 'failed', p_reason_code, left(p_error, 2000), p_details);
      return 'pending';
    end if;
    v_status := 'expired';
    v_reason := 'reply_window_expired';
  end if;

  -- It worked, so an earlier permission problem is solved.
  if v_status = 'accepted' then
    update public.instagram_accounts set permission_error = null
    where id = v_job.instagram_account_id and permission_error is not null;
  end if;
  perform private.close_queue_job(
    v_job, v_status, v_reason, p_error, p_message_id, p_recipient_id, p_details);
  return v_status;
end;
$$;

-- -----------------------------------------------------------------------------
-- Review of uncertain jobs, by the admin after looking in the Instagram inbox
--   confirmed_sent  it's there
--   not_sent        it isn't there, leave it
--   send_again      it isn't there, try once more
-- DK030: nothing to review. DK031: it may not be sent any more (reason in DETAIL).
-- -----------------------------------------------------------------------------
create function public.review_message(p_id uuid, p_outcome text)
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
      -- Exactly one more try.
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
end;
$$;

-- -----------------------------------------------------------------------------
-- Edge Function calls, counted per day (the Supabase plan limits them)
-- -----------------------------------------------------------------------------
create table public.edge_function_calls (
  day date not null default (now() at time zone 'utc')::date,
  function_name text not null,
  caller text not null,
  calls integer not null default 0,
  failures integer not null default 0,
  primary key (day, function_name, caller),
  constraint edge_function_calls_name_format check (function_name ~ '^[a-z0-9-]{1,60}$'),
  constraint edge_function_calls_caller_valid check (caller in ('cron', 'request'))
);
comment on table public.edge_function_calls is 'Counted by the functions themselves, so calls that Supabase rejected first are missing. The dashboard has the exact number.';
alter table public.edge_function_calls enable row level security;
revoke all on table public.edge_function_calls from anon, authenticated;
grant select on table public.edge_function_calls to authenticated;
grant all on table public.edge_function_calls to service_role;
create policy "Admins read edge function calls"
  on public.edge_function_calls for select to authenticated
  using ((select private.is_admin()));

create function public.record_function_call(p_function text, p_caller text, p_failed boolean)
returns void
language sql
set search_path = ''
as $$
  insert into public.edge_function_calls as c (function_name, caller, calls, failures)
  values (p_function, p_caller, 1, p_failed::integer)
  on conflict (day, function_name, caller) do update
  set calls = c.calls + 1, failures = c.failures + excluded.failures;
$$;

-- -----------------------------------------------------------------------------
-- Scheduled jobs. Cron runs these inside the database, and they call an Edge
-- Function only when there is work: an idle day costs one call.
-- -----------------------------------------------------------------------------
create function private.call_edge_function(p_name text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cron_secret';
  if v_url is null or v_secret is null then
    raise exception 'project_url or cron_secret is missing in Vault: run private.schedule_jobs()';
  end if;
  perform net.http_post(
    url := v_url || '/functions/v1/' || p_name,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
end;
$$;

-- Every minute: the recovery path for retries and for work the webhook's own
-- run didn't finish. True when it called the worker.
create function private.run_message_worker()
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  perform private.sweep_message_queue();
  if exists (
    select 1 from public.message_queue c
    where c.status in ('pending', 'processing')
      and private.message_is_free(c)
      and private.sending_open(c.instagram_account_id, c.message_type)
      -- Just stored: the webhook's own run is on it.
      and (c.attempts > 0 or c.created_at < now() - interval '20 seconds')
  ) or exists (
    -- The same condition as claim_webhook_events(). It also gives up on old ones.
    select 1 from public.webhook_events e
    where e.status = 'queued' and e.next_attempt_at <= now()
      and (e.locked_at is null or e.locked_at < now() - interval '5 minutes')
      and (e.attempts > 0 or e.received_at < now() - interval '20 seconds')
  ) then
    perform private.call_edge_function('send-private-reply');
    return true;
  end if;
  return false;
end;
$$;

-- Daily. Meta refreshes tokens that are at least 24 hours old and not expired;
-- the function applies that, and starts 30 days before the 60 days are over.
create function private.run_token_refresh()
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.instagram_accounts a
    where a.is_active and a.token_expires_at > now() and a.health <> 'token_invalid'
  ) then
    return false;
  end if;
  perform private.call_edge_function('refresh-instagram-token');
  return true;
end;
$$;

-- Daily, database only. Jobs that wait for review are kept.
create function private.run_cleanup()
returns void
language plpgsql
set search_path = ''
as $$
declare
  -- Longer than Meta's 7 days, so a purged job can't be queued again.
  v_before timestamptz :=
    now() - make_interval(days => private.setting_int('messages.retention_days', 90, 14, 3650));
begin
  perform public.purge_webhook_events();
  delete from public.message_logs where created_at < v_before;
  delete from public.message_queue where completed_at < v_before and status <> 'uncertain';
  delete from public.edge_function_calls where day < current_date - 400;
  -- Supabase never clears this one.
  if to_regclass('cron.job_run_details') is not null then
    execute 'delete from cron.job_run_details where end_time < now() - interval ''3 days''';
  end if;
end;
$$;

-- Run once in the SQL Editor, and again after changing the URL or the secret.
create function private.schedule_jobs(p_project_url text, p_cron_secret text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_item record;
  v_id uuid;
begin
  if p_project_url is null or p_project_url !~ '^https://[a-z0-9.-]+$' then
    raise exception 'the project URL must look like https://<project-ref>.supabase.co';
  end if;
  if coalesce(char_length(p_cron_secret), 0) < 32 then
    raise exception 'the cron secret must have at least 32 characters: openssl rand -hex 32';
  end if;
  if to_regnamespace('cron') is null or to_regnamespace('net') is null then
    raise exception 'enable the Cron and pg_net integrations in the Supabase dashboard first';
  end if;

  for v_item in
    select * from (values ('project_url', p_project_url), ('cron_secret', p_cron_secret)) as v(name, secret)
  loop
    select id into v_id from vault.secrets where name = v_item.name;
    if v_id is null then
      perform vault.create_secret(v_item.secret, v_item.name);
    else
      perform vault.update_secret(v_id, v_item.secret);
    end if;
  end loop;

  -- The same name replaces the earlier job, also the ones from older instructions.
  perform cron.schedule('send-private-reply', '* * * * *', 'select private.run_message_worker()');
  perform cron.schedule('refresh-instagram-token', '30 21 * * *', 'select private.run_token_refresh()');
  perform cron.schedule('purge-webhook-events', '15 21 * * *', 'select private.run_cleanup()');
end;
$$;

-- -----------------------------------------------------------------------------
-- Privileges
-- -----------------------------------------------------------------------------
do $$
declare
  fn regprocedure;
begin
  -- Only for the database owner, who runs the Cron jobs.
  foreach fn in array array[
    'private.call_edge_function(text)',
    'private.run_message_worker()',
    'private.run_token_refresh()',
    'private.run_cleanup()',
    'private.schedule_jobs(text, text)',
    'private.cancel_jobs_of_automation()',
    'private.cancel_jobs_of_product()',
    'private.cancel_jobs_of_link()'
  ]::regprocedure[]
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
  end loop;

  foreach fn in array array[
    'private.setting_int(text, integer, integer, integer)',
    'private.message_is_free(public.message_queue)',
    'private.sending_open(uuid, text)',
    'private.cancel_pending_jobs(text, uuid, uuid, uuid, uuid)',
    'private.sweep_message_queue()',
    'public.claim_message_jobs(integer, interval)',
    'public.record_function_call(text, text, boolean)'
  ]::regprocedure[]
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
revoke all on function public.review_message(uuid, text) from public, anon;
grant execute on function public.review_message(uuid, text) to authenticated;
