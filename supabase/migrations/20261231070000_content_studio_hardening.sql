-- =============================================================================
-- DealKhoj Content Studio: Production Settings, Strict Cleanup & Safe Rollout
--
-- Non-destructive additive migration:
-- * Seeds configurable Content Studio settings in `public.settings`.
-- * Enforces `studio.enabled` (global pause/resume) in claim & cron pre-checks.
-- * Strict cleanup rule: auto-cleanup ONLY deletes verified `published` videos
--   after `published_at + retention_hours` (min 24h) and NEVER deletes assets
--   referenced by any other active job, or cancelled/abandoned uploads (those
--   require explicit admin confirmation).
-- * Adds `public.retry_reel_automation_activation(uuid)` so post-publish
--   automation failures can be retried WITHOUT ever republishing the Reel.
-- * Keeps `private.schedule_jobs()` scoped to existing approved jobs; adds
--   separate `private.schedule_studio_jobs()` / `unschedule_studio_jobs()` so
--   Studio Cron jobs are only enabled after testing and approval.
-- * Adds `public.get_studio_health()` for `/admin/system-health`.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Studio settings (Asia/Kolkata slots, limits, retention, pause/resume)
-- -----------------------------------------------------------------------------
insert into public.settings (key, value, description) values
  ('studio.enabled', 'true'::jsonb, 'Global Content Studio publishing switch (false pauses automatic publishing).'),
  ('studio.daily_slots', '["10:00", "14:00", "19:00"]'::jsonb, 'Default daily Reel publishing slots in Asia/Kolkata (HH:mm).'),
  ('studio.max_daily_reels', '3'::jsonb, 'Maximum Reels auto-scheduled per day.'),
  ('studio.retention_hours', '24'::jsonb, 'Hours to keep Cloudinary staging video after verified publication (minimum 24).'),
  ('studio.missed_window_hours', '6'::jsonb, 'Hold scheduled Reels for manual review if missed by more than this many hours.'),
  ('studio.max_retries', '5'::jsonb, 'Default maximum publishing retry attempts per Reel.')
on conflict (key) do nothing;

create or replace function private.studio_enabled()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(
    (select value = 'true'::jsonb from public.settings where key = 'studio.enabled'),
    true
  );
$$;

create or replace function private.studio_retention_hours()
returns integer
language sql
stable
set search_path = ''
as $$
  select greatest(private.setting_int('studio.retention_hours', 24, 24, 720), 24);
$$;

create or replace function private.studio_missed_window_hours()
returns integer
language sql
stable
set search_path = ''
as $$
  select private.setting_int('studio.missed_window_hours', 6, 1, 168);
$$;

revoke all on function private.studio_enabled() from public, anon, authenticated;
revoke all on function private.studio_retention_hours() from public, anon, authenticated;
revoke all on function private.studio_missed_window_hours() from public, anon, authenticated;
grant execute on function private.studio_enabled() to service_role;
grant execute on function private.studio_retention_hours() to service_role;
grant execute on function private.studio_missed_window_hours() to service_role;

-- -----------------------------------------------------------------------------
-- 2. Strict auto-cleanup: ONLY verified published reels past retention
--    (cancelled & abandoned uploads require explicit admin confirmation)
-- -----------------------------------------------------------------------------
create or replace function public.list_cloudinary_videos_for_cleanup(p_limit integer default 10)
returns table (
  id uuid,
  cloudinary_public_id text,
  cloudinary_delivery_type text,
  cloudinary_format text,
  status text,
  ig_media_id text,
  published_at timestamptz
)
language sql
stable
set search_path = ''
as $$
  select
    r.id,
    r.cloudinary_public_id,
    r.cloudinary_delivery_type,
    r.cloudinary_format,
    r.status,
    r.ig_media_id,
    r.published_at
  from public.scheduled_reels r
  where r.cloudinary_public_id is not null
    and r.cloudinary_deleted_at is null
    and r.cloudinary_delete_attempts < 10
    and r.status = 'published'
    and r.ig_media_id is not null
    and r.published_at is not null
    and r.published_at + make_interval(hours => private.studio_retention_hours()) <= now()
    and (r.cloudinary_delete_after is null or r.cloudinary_delete_after <= now())
    -- Never delete a Cloudinary asset referenced by another active job.
    and not exists (
      select 1
      from public.scheduled_reels other
      where other.id <> r.id
        and other.cloudinary_public_id = r.cloudinary_public_id
        and other.cloudinary_deleted_at is null
        and other.status not in ('published', 'cancelled')
    )
  order by coalesce(r.cloudinary_delete_after, r.published_at) asc
  limit least(greatest(coalesce(p_limit, 10), 1), 50);
$$;

-- -----------------------------------------------------------------------------
-- 3. Update claim_scheduled_reels to respect global pause & configurable window
-- -----------------------------------------------------------------------------
create or replace function public.claim_scheduled_reels(
  p_limit integer default 3,
  p_lock_timeout interval default interval '5 minutes',
  p_missed_window interval default null
)
returns setof public.scheduled_reels
language plpgsql
set search_path = ''
as $$
declare
  v_row public.scheduled_reels;
  v_missed interval := coalesce(
    p_missed_window,
    make_interval(hours => private.studio_missed_window_hours())
  );
begin
  -- Respect global Content Studio pause switch.
  if not private.studio_enabled() then
    return;
  end if;

  -- 1. Move crashed `publishing` leases to `unknown` for reconciliation.
  for v_row in
    select * from public.scheduled_reels r
    where r.status = 'publishing'
      and r.locked_at < now() - p_lock_timeout
    for update skip locked
  loop
    update public.scheduled_reels
    set status = 'unknown',
        locked_at = null,
        next_attempt_at = now(),
        error_code = 'publish_interrupted',
        last_error = 'The worker stopped during publishing. Checking Instagram container status before retrying.'
    where id = v_row.id;
    perform public.record_reel_publish_log(
      v_row.id,
      'publish_unknown',
      'warning',
      'Worker lease expired during media_publish; marked unknown for container reconciliation.'
    );
  end loop;

  -- 2. Hold overdue `scheduled` reels past the configurable missed-schedule window.
  for v_row in
    select * from public.scheduled_reels r
    where r.status = 'scheduled'
      and r.ig_container_id is null
      and r.scheduled_for is not null
      and r.scheduled_for < now() - v_missed
    for update skip locked
  loop
    update public.scheduled_reels
    set status = 'failed',
        locked_at = null,
        error_code = 'missed_schedule_window',
        last_error = 'Scheduled publish time was missed past the safety window. Reschedule or click Publish Now.'
    where id = v_row.id;
    perform public.record_reel_publish_log(
      v_row.id,
      'publish_failed',
      'warning',
      'Held automatically because scheduled time was missed past the configured window.'
    );
  end loop;

  -- 3. Claim due rows atomically for processing.
  return query
  update public.scheduled_reels r
  set locked_at = now(),
      attempts = case
        when r.status in ('scheduled', 'creating_container') then r.attempts + 1
        else r.attempts
      end
  where r.id in (
    select c.id
    from public.scheduled_reels c
    join public.instagram_accounts a on a.id = c.instagram_account_id and a.is_active
    where a.health <> 'token_invalid'
      and (a.token_expires_at is null or a.token_expires_at > now())
      and (a.sending_paused_until is null or a.sending_paused_until <= now())
      and c.cloudinary_public_id is not null
      and c.cloudinary_deleted_at is null
      and (
        (
          c.status = 'scheduled'
          and c.scheduled_for <= now()
          and (c.next_attempt_at is null or c.next_attempt_at <= now())
          and c.attempts < c.max_attempts
        )
        or (
          c.status in ('creating_container', 'processing', 'unknown')
          and (c.next_attempt_at is null or c.next_attempt_at <= now())
          and (c.locked_at is null or c.locked_at < now() - p_lock_timeout)
        )
      )
    order by coalesce(c.next_attempt_at, c.scheduled_for, c.created_at)
    limit least(greatest(coalesce(p_limit, 3), 1), 10)
    for update of c skip locked
  )
  returning r.*;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Honor configurable retention_hours (min 24h) in record_reel_published
-- -----------------------------------------------------------------------------
create or replace function public.record_reel_published(
  p_scheduled_reel_id uuid,
  p_ig_media_id text,
  p_permalink text default null,
  p_published_at timestamptz default now(),
  p_caption text default null
)
returns table (
  published_reel_id uuid,
  automation_id uuid,
  automation_activation_status text
)
language plpgsql
set search_path = ''
as $$
declare
  v_sched public.scheduled_reels;
  v_reel_id uuid;
  v_published_at timestamptz := coalesce(p_published_at, now());
  v_retention_hours integer := private.studio_retention_hours();
  v_delete_after timestamptz := v_published_at + make_interval(hours => v_retention_hours);
  v_automation_id uuid;
  v_auto_status text := 'not_requested';
  v_auto_error text;
  v_name text;
begin
  select * into v_sched
  from public.scheduled_reels
  where id = p_scheduled_reel_id
  for update;
  if not found then
    raise exception 'scheduled reel not found';
  end if;

  if v_sched.status = 'published' and v_sched.published_reel_id is not null then
    return query select v_sched.published_reel_id, v_sched.automation_id, v_sched.automation_activation_status;
    return;
  end if;

  insert into public.instagram_reels as r (
    instagram_account_id,
    ig_media_id,
    caption,
    media_type,
    media_product_type,
    permalink,
    published_at,
    is_comment_enabled,
    product_id,
    last_synced_at
  )
  values (
    v_sched.instagram_account_id,
    p_ig_media_id,
    left(coalesce(p_caption, v_sched.caption), 2200),
    'VIDEO',
    'REELS',
    p_permalink,
    v_published_at,
    true,
    v_sched.product_id,
    now()
  )
  on conflict (ig_media_id) do update
  set media_type = excluded.media_type,
      media_product_type = 'REELS',
      caption = coalesce(excluded.caption, r.caption),
      permalink = coalesce(excluded.permalink, r.permalink),
      published_at = coalesce(excluded.published_at, r.published_at),
      is_comment_enabled = coalesce(r.is_comment_enabled, true),
      product_id = coalesce(r.product_id, excluded.product_id),
      missing_since = null,
      last_synced_at = now()
  returning r.id into v_reel_id;

  v_automation_id := v_sched.automation_id;
  if v_sched.auto_enable_automation and v_automation_id is null then
    v_auto_status := 'pending';
    v_name := coalesce(
      nullif(btrim(v_sched.automation_name), ''),
      nullif(btrim(v_sched.title), ''),
      'Reel ' || right(p_ig_media_id, 6) || ' automation'
    );
    begin
      insert into public.automations (
        name, reel_id, product_id, affiliate_link_id, trigger_type,
        trigger_keywords, match_mode, public_reply_template, private_reply_template, is_enabled
      )
      values (
        left(v_name, 120), v_reel_id, v_sched.product_id, v_sched.affiliate_link_id, 'comment',
        v_sched.trigger_keywords, v_sched.match_mode, v_sched.public_reply_template,
        v_sched.private_reply_template, true
      )
      returning id into v_automation_id;
      v_auto_status := 'active';
      perform public.record_reel_publish_log(
        p_scheduled_reel_id, 'automation_activated', 'ok',
        'Comment-to-DM automation created and enabled automatically.',
        jsonb_build_object('automation_id', v_automation_id, 'reel_id', v_reel_id)
      );
    exception when others then
      v_auto_status := 'failed_guard';
      v_auto_error := left(SQLERRM, 1000);
      begin
        insert into public.automations (
          name, reel_id, product_id, affiliate_link_id, trigger_type,
          trigger_keywords, match_mode, public_reply_template, private_reply_template, is_enabled
        )
        values (
          left(v_name, 120), v_reel_id, v_sched.product_id, v_sched.affiliate_link_id, 'comment',
          v_sched.trigger_keywords, v_sched.match_mode, v_sched.public_reply_template,
          v_sched.private_reply_template, false
        )
        returning id into v_automation_id;
      exception when others then
        v_automation_id := null;
      end;
      perform public.record_reel_publish_log(
        p_scheduled_reel_id, 'automation_failed', 'warning',
        'Reel published, but automation could not be enabled automatically: ' || v_auto_error,
        jsonb_build_object('automation_id', v_automation_id, 'reel_id', v_reel_id)
      );
    end;
  elsif v_sched.automation_id is not null then
    v_auto_status := v_sched.automation_activation_status;
  end if;

  update public.scheduled_reels
  set status = 'published',
      ig_media_id = p_ig_media_id,
      permalink = coalesce(p_permalink, permalink),
      published_at = v_published_at,
      published_reel_id = v_reel_id,
      cloudinary_delete_after = case
        when cloudinary_public_id is not null and cloudinary_deleted_at is null
          then greatest(coalesce(cloudinary_delete_after, v_delete_after), v_delete_after)
        else cloudinary_delete_after
      end,
      locked_at = null,
      next_attempt_at = null,
      last_error = null,
      error_code = null,
      automation_id = v_automation_id,
      automation_activation_status = v_auto_status,
      automation_activation_error = v_auto_error
  where id = p_scheduled_reel_id;

  perform public.record_reel_publish_log(
    p_scheduled_reel_id, 'published', 'ok',
    format('Reel published on Instagram. Temporary Cloudinary video scheduled for cleanup after %s hours.', v_retention_hours),
    jsonb_build_object('ig_media_id', p_ig_media_id, 'reel_id', v_reel_id, 'cloudinary_delete_after', v_delete_after)
  );

  return query select v_reel_id, v_automation_id, v_auto_status;
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Retry ONLY automation activation on an already-published Reel
--    (NEVER touches Meta or republishes!)
-- -----------------------------------------------------------------------------
create or replace function public.retry_reel_automation_activation(p_scheduled_reel_id uuid)
returns table (
  automation_id uuid,
  automation_activation_status text,
  error_message text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sched public.scheduled_reels;
  v_automation_id uuid;
  v_name text;
begin
  if current_user <> 'service_role' and not private.is_admin() then
    raise exception 'permission denied: admin only' using errcode = '42501';
  end if;

  select * into v_sched
  from public.scheduled_reels
  where id = p_scheduled_reel_id
  for update;
  if not found then
    raise exception 'scheduled reel not found';
  end if;
  if v_sched.status <> 'published' or v_sched.published_reel_id is null then
    raise exception 'reel is not published yet';
  end if;
  if not v_sched.auto_enable_automation then
    raise exception 'automatic automation activation is not enabled for this reel';
  end if;

  v_automation_id := v_sched.automation_id;
  v_name := coalesce(
    nullif(btrim(v_sched.automation_name), ''),
    nullif(btrim(v_sched.title), ''),
    'Reel ' || right(v_sched.ig_media_id, 6) || ' automation'
  );

  begin
    if v_automation_id is not null then
      update public.automations
      set is_enabled = true
      where id = v_automation_id
        and archived_at is null;
    else
      insert into public.automations (
        name, reel_id, product_id, affiliate_link_id, trigger_type,
        trigger_keywords, match_mode, public_reply_template, private_reply_template, is_enabled
      )
      values (
        left(v_name, 120), v_sched.published_reel_id, v_sched.product_id, v_sched.affiliate_link_id, 'comment',
        v_sched.trigger_keywords, v_sched.match_mode, v_sched.public_reply_template,
        v_sched.private_reply_template, true
      )
      returning id into v_automation_id;
    end if;

    update public.scheduled_reels
    set automation_id = v_automation_id,
        automation_activation_status = 'active',
        automation_activation_error = null
    where id = p_scheduled_reel_id;

    perform public.record_reel_publish_log(
      p_scheduled_reel_id, 'automation_activated', 'ok',
      'Comment-to-DM automation activated on retry without republishing the Reel.',
      jsonb_build_object('automation_id', v_automation_id)
    );

    return query select v_automation_id, 'active'::text, null::text;
  exception when others then
    update public.scheduled_reels
    set automation_activation_status = 'failed_guard',
        automation_activation_error = left(SQLERRM, 1000)
    where id = p_scheduled_reel_id;

    perform public.record_reel_publish_log(
      p_scheduled_reel_id, 'automation_failed', 'warning',
      'Retry automation activation failed: ' || left(SQLERRM, 900)
    );

    return query select v_automation_id, 'failed_guard'::text, left(SQLERRM, 1000);
  end;
end;
$$;

revoke all on function public.retry_reel_automation_activation(uuid) from public, anon;
grant execute on function public.retry_reel_automation_activation(uuid) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. Content Studio worker health telemetry for /admin/system-health
-- -----------------------------------------------------------------------------
create or replace function public.get_studio_health()
returns table (
  studio_enabled boolean,
  scheduled_due_overdue bigint,
  processing_stuck bigint,
  failed_count bigint,
  unknown_count bigint,
  cleanup_due_count bigint,
  manual_cleanup_count bigint,
  staging_videos bigint,
  staging_bytes bigint,
  retention_hours integer,
  missed_window_hours integer,
  max_daily_reels integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if current_user <> 'service_role' and not private.is_admin() then
    raise exception 'permission denied: admin only' using errcode = '42501';
  end if;

  return query select
    private.studio_enabled(),
    (select count(*) from public.scheduled_reels
      where status = 'scheduled' and scheduled_for < now() - interval '10 minutes'),
    (select count(*) from public.scheduled_reels
      where status in ('creating_container', 'processing', 'publishing')
        and coalesce(locked_at, updated_at) < now() - interval '40 minutes'),
    (select count(*) from public.scheduled_reels where status = 'failed'),
    (select count(*) from public.scheduled_reels where status = 'unknown'),
    (select count(*) from public.list_cloudinary_videos_for_cleanup(50)),
    (select count(*) from public.scheduled_reels
      where cloudinary_public_id is not null and cloudinary_deleted_at is null
        and (status = 'cancelled' or (status = 'uploading' and created_at <= now() - interval '24 hours'))),
    (select count(*) from public.scheduled_reels
      where cloudinary_public_id is not null and cloudinary_deleted_at is null),
    coalesce((select sum(cloudinary_bytes)::bigint from public.scheduled_reels
      where cloudinary_public_id is not null and cloudinary_deleted_at is null), 0),
    private.studio_retention_hours(),
    private.studio_missed_window_hours(),
    private.setting_int('studio.max_daily_reels', 3, 1, 25);
end;
$$;

revoke all on function public.get_studio_health() from public, anon;
grant execute on function public.get_studio_health() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 7. Cron isolation: keep private.schedule_jobs() scoped to existing 4 jobs;
--    Studio cron jobs are activated ONLY via private.schedule_studio_jobs()
--    after live testing and explicit user approval.
-- -----------------------------------------------------------------------------
create or replace function private.run_reel_publisher()
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  if not private.studio_enabled() then
    return false;
  end if;
  if not exists (
    select 1
    from public.scheduled_reels r
    join public.instagram_accounts a on a.id = r.instagram_account_id and a.is_active
    where a.health <> 'token_invalid'
      and (a.token_expires_at is null or a.token_expires_at > now())
      and (a.sending_paused_until is null or a.sending_paused_until <= now())
      and a.permissions @> array['instagram_content_publish']
      and r.cloudinary_public_id is not null
      and r.cloudinary_deleted_at is null
      and (
        (
          r.status = 'scheduled'
          and r.scheduled_for <= now()
          and (r.next_attempt_at is null or r.next_attempt_at <= now())
          and r.attempts < r.max_attempts
        )
        or (
          r.status in ('creating_container', 'processing', 'unknown')
          and (r.next_attempt_at is null or r.next_attempt_at <= now())
          and (r.locked_at is null or r.locked_at < now() - interval '5 minutes')
        )
        or (
          r.status = 'publishing'
          and r.locked_at < now() - interval '5 minutes'
        )
      )
  ) then
    return false;
  end if;
  perform private.call_edge_function('publish-scheduled-reels');
  return true;
end;
$$;

create or replace function private.schedule_jobs(p_project_url text, p_cron_secret text)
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

  perform cron.schedule('send-private-reply', '* * * * *', 'select private.run_message_worker()');
  perform cron.schedule('poll-instagram-comments', '*/2 * * * *', 'select private.run_comment_poll()');
  perform cron.schedule('refresh-instagram-token', '30 21 * * *', 'select private.run_token_refresh()');
  perform cron.schedule('purge-webhook-events', '15 21 * * *', 'select private.run_cleanup()');
end;
$$;

create or replace function private.schedule_studio_jobs()
returns void
language plpgsql
set search_path = ''
as $$
begin
  if to_regnamespace('cron') is null or to_regnamespace('net') is null then
    raise exception 'enable the Cron and pg_net integrations in the Supabase dashboard first';
  end if;
  perform cron.schedule('publish-scheduled-reels', '* * * * *', 'select private.run_reel_publisher()');
  perform cron.schedule('cleanup-reel-videos', '0 * * * *', 'select private.run_reel_video_cleanup()');
end;
$$;

create or replace function private.unschedule_studio_jobs()
returns void
language plpgsql
set search_path = ''
as $$
begin
  if to_regnamespace('cron') is null then
    return;
  end if;
  perform cron.unschedule(jobid)
  from cron.job
  where jobname in ('publish-scheduled-reels', 'cleanup-reel-videos');
end;
$$;

revoke all on function private.schedule_studio_jobs() from public, anon, authenticated, service_role;
revoke all on function private.unschedule_studio_jobs() from public, anon, authenticated, service_role;
