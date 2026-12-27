-- =============================================================================
-- DealKhoj Content Studio: Final Pre-Deployment Verification Hardening
--
-- Non-destructive additive migration addressing:
-- 1. `publication_verified_at` timestamp (cleanup eligibility strictly computed
--    from when DealKhoj verified publication succeeded, never from initial
--    request time or potentially skewed external timestamps).
-- 2. Global pause (`studio.enabled = false`) blocks NEW publishing starts
--    (`scheduled`, `creating_container`) while still allowing safe
--    reconciliation of already-started operations (`processing`, `unknown`,
--    stale `publishing` leases).
-- 3. Namespace safety guard in SQL cleanup RPC (`reels-staging/<uuid>/<uuid>`
--    only; mathematically impossible to return `products/*` or unrelated assets).
-- =============================================================================

alter table public.scheduled_reels
  add column if not exists publication_verified_at timestamptz;

comment on column public.scheduled_reels.publication_verified_at is
  'Server UTC timestamp when DealKhoj verified the Reel exists live on Instagram (via media_publish + media node read). Auto-cleanup retention is measured strictly from this timestamp.';

-- Backfill existing published rows safely (if any).
update public.scheduled_reels
set publication_verified_at = published_at
where status = 'published'
  and ig_media_id is not null
  and published_at is not null
  and publication_verified_at is null;

alter table public.scheduled_reels
  drop constraint if exists scheduled_reels_delete_after_safe,
  add constraint scheduled_reels_delete_after_safe check (
    publication_verified_at is null
    or cloudinary_delete_after is null
    or cloudinary_delete_after >= publication_verified_at + interval '24 hours'
  );

-- -----------------------------------------------------------------------------
-- 1. Update record_reel_published to record publication_verified_at separately
--    from Instagram's published_at timestamp.
-- -----------------------------------------------------------------------------
drop function if exists public.record_reel_published(uuid, text, text, timestamptz, text);

create function public.record_reel_published(
  p_scheduled_reel_id uuid,
  p_ig_media_id text,
  p_permalink text default null,
  p_published_at timestamptz default now(),
  p_caption text default null,
  p_verified boolean default true
)
returns table (
  published_reel_id uuid,
  automation_id uuid,
  automation_activation_status text,
  publication_verified_at timestamptz
)
language plpgsql
set search_path = ''
as $$
declare
  v_sched public.scheduled_reels;
  v_reel_id uuid;
  v_published_at timestamptz := coalesce(p_published_at, now());
  v_verified_at timestamptz := case when coalesce(p_verified, false) then now() else null end;
  v_retention_hours integer := private.studio_retention_hours();
  v_delete_after timestamptz := case
    when v_verified_at is not null then v_verified_at + make_interval(hours => v_retention_hours)
    else null
  end;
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

  -- If already published, allow updating publication_verified_at when verifying later.
  if v_sched.status = 'published' and v_sched.published_reel_id is not null then
    if v_sched.publication_verified_at is null and v_verified_at is not null then
      update public.scheduled_reels
      set publication_verified_at = v_verified_at,
          permalink = coalesce(p_permalink, permalink),
          cloudinary_delete_after = case
            when cloudinary_public_id is not null and cloudinary_deleted_at is null
              then v_verified_at + make_interval(hours => v_retention_hours)
            else cloudinary_delete_after
          end
      where id = p_scheduled_reel_id;
      perform public.record_reel_publish_log(
        p_scheduled_reel_id, 'published', 'ok',
        format('Publication verified on Instagram. Cloudinary cleanup scheduled %s hours from verification.', v_retention_hours),
        jsonb_build_object('ig_media_id', p_ig_media_id, 'publication_verified_at', v_verified_at)
      );
      return query select v_sched.published_reel_id, v_sched.automation_id, v_sched.automation_activation_status, v_verified_at;
      return;
    end if;
    return query select v_sched.published_reel_id, v_sched.automation_id, v_sched.automation_activation_status, v_sched.publication_verified_at;
    return;
  end if;

  insert into public.instagram_reels as r (
    instagram_account_id, ig_media_id, caption, media_type, media_product_type,
    permalink, published_at, is_comment_enabled, product_id, last_synced_at
  )
  values (
    v_sched.instagram_account_id, p_ig_media_id, left(coalesce(p_caption, v_sched.caption), 2200),
    'VIDEO', 'REELS', p_permalink, v_published_at, true, v_sched.product_id, now()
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
      publication_verified_at = v_verified_at,
      published_reel_id = v_reel_id,
      cloudinary_delete_after = case
        when v_delete_after is not null and cloudinary_public_id is not null and cloudinary_deleted_at is null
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
    p_scheduled_reel_id, 'published', case when v_verified_at is not null then 'ok' else 'warning' end,
    case
      when v_verified_at is not null then
        format('Reel published and verified on Instagram. Cloudinary cleanup scheduled %s hours after verification.', v_retention_hours)
      else
        'Reel accepted by media_publish, but verification read failed. Cloudinary cleanup clock will NOT start until verification succeeds.'
    end,
    jsonb_build_object(
      'ig_media_id', p_ig_media_id,
      'reel_id', v_reel_id,
      'publication_verified_at', v_verified_at,
      'cloudinary_delete_after', v_delete_after
    )
  );

  return query select v_reel_id, v_automation_id, v_auto_status, v_verified_at;
end;
$$;

revoke all on function public.record_reel_published(uuid, text, text, timestamptz, text, boolean) from public, anon, authenticated;
grant execute on function public.record_reel_published(uuid, text, text, timestamptz, text, boolean) to service_role;

-- -----------------------------------------------------------------------------
-- 2. Strict auto-cleanup based ONLY on `publication_verified_at` AND strictly
--    scoped to `reels-staging/<uuid>/<uuid>` (never products/* or unrelated).
-- -----------------------------------------------------------------------------
drop function if exists public.list_cloudinary_videos_for_cleanup(integer);

create function public.list_cloudinary_videos_for_cleanup(p_limit integer default 10)
returns table (
  id uuid,
  cloudinary_public_id text,
  cloudinary_delivery_type text,
  cloudinary_format text,
  status text,
  ig_media_id text,
  published_at timestamptz,
  publication_verified_at timestamptz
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
    r.published_at,
    r.publication_verified_at
  from public.scheduled_reels r
  where r.cloudinary_public_id is not null
    and r.cloudinary_deleted_at is null
    and r.cloudinary_delete_attempts < 10
    and r.status = 'published'
    and r.ig_media_id is not null
    and r.publication_verified_at is not null
    and r.publication_verified_at + make_interval(hours => private.studio_retention_hours()) <= now()
    and (r.cloudinary_delete_after is null or r.cloudinary_delete_after <= now())
    -- Strict staging namespace guard: never touch product images or unrelated assets.
    and r.cloudinary_public_id ~ '(^|/)reels-staging/[0-9a-f-]{36}/[0-9a-f-]{36}$'
    and r.cloudinary_public_id not like '%products/%'
    and r.cloudinary_public_id not like '%..%'
    -- Never delete a Cloudinary asset referenced by another active job.
    and not exists (
      select 1
      from public.scheduled_reels other
      where other.id <> r.id
        and other.cloudinary_public_id = r.cloudinary_public_id
        and other.cloudinary_deleted_at is null
        and other.status not in ('published', 'cancelled')
    )
  order by coalesce(r.cloudinary_delete_after, r.publication_verified_at) asc
  limit least(greatest(coalesce(p_limit, 10), 1), 50);
$$;

revoke all on function public.list_cloudinary_videos_for_cleanup(integer) from public, anon, authenticated;
grant execute on function public.list_cloudinary_videos_for_cleanup(integer) to service_role;

-- -----------------------------------------------------------------------------
-- 3. Global pause blocks NEW publishing starts (`scheduled`, `creating_container`)
--    while STILL allowing safe reconciliation of already-started operations
--    (`unknown`, stale `publishing` leases -> `unknown`).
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
  v_enabled boolean := private.studio_enabled();
  v_missed interval := coalesce(
    p_missed_window,
    make_interval(hours => private.studio_missed_window_hours())
  );
begin
  -- 1. ALWAYS recover crashed `publishing` leases to `unknown` for safe reconciliation.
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
      v_row.id, 'publish_unknown', 'warning',
      'Worker lease expired during media_publish; marked unknown for container reconciliation.'
    );
  end loop;

  -- 2. Only hold missed schedules when Studio is active.
  if v_enabled then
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
        v_row.id, 'publish_failed', 'warning',
        'Held automatically because scheduled time was missed past the configured window.'
      );
    end loop;
  end if;

  -- 3. Claim rows: when paused, ONLY reconcile `unknown` (already-started publish calls).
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
          v_enabled
          and c.status = 'scheduled'
          and c.scheduled_for <= now()
          and (c.next_attempt_at is null or c.next_attempt_at <= now())
          and c.attempts < c.max_attempts
        )
        or (
          v_enabled
          and c.status in ('creating_container', 'processing')
          and (c.next_attempt_at is null or c.next_attempt_at <= now())
          and (c.locked_at is null or c.locked_at < now() - p_lock_timeout)
        )
        or (
          -- ALWAYS reconcile already-started unknown operations even while paused.
          c.status = 'unknown'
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

-- Allow Cron pre-check to wake up for `unknown` reconciliation even when paused.
create or replace function private.run_reel_publisher()
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_enabled boolean := private.studio_enabled();
begin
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
          v_enabled
          and r.status = 'scheduled'
          and r.scheduled_for <= now()
          and (r.next_attempt_at is null or r.next_attempt_at <= now())
          and r.attempts < r.max_attempts
        )
        or (
          v_enabled
          and r.status in ('creating_container', 'processing')
          and (r.next_attempt_at is null or r.next_attempt_at <= now())
          and (r.locked_at is null or r.locked_at < now() - interval '5 minutes')
        )
        or (
          r.status = 'unknown'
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
