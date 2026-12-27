-- =============================================================================
-- DealKhoj Content Studio: Instagram Reel Scheduling, Publishing & 24h Cleanup
--
-- * `public.scheduled_reels` permanently stores publishing history, Instagram
--   media IDs, product links, and comment-to-DM automation mappings.
-- * Temporary Cloudinary video staging fields (`cloudinary_public_id`, etc.)
--   are cleaned up 24 hours after verified successful publication (or on
--   cancellation / abandoned uploads > 24h).
-- * Unpublished reels are NOT inserted into `public.instagram_reels` (which
--   requires `ig_media_id NOT NULL`). Once `media_publish` succeeds,
--   `public.record_reel_published()` upserts `public.instagram_reels` and
--   activates the linked comment-to-DM automation safely.
-- * Cron pre-checks avoid Edge Function invocations when idle.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. scheduled_reels (permanent history + staging reference)
-- -----------------------------------------------------------------------------
create table public.scheduled_reels (
  id uuid primary key default gen_random_uuid(),
  instagram_account_id uuid not null references public.instagram_accounts (id) on delete restrict,
  created_by uuid references public.profiles (id) on delete set null,

  -- Content metadata
  title text,
  caption text,
  hashtags text[] not null default '{}'::text[],
  share_to_feed boolean not null default true,
  thumb_offset_ms integer,

  -- Temporary Cloudinary video staging
  cloudinary_public_id text,
  cloudinary_resource_type text not null default 'video',
  cloudinary_format text,
  cloudinary_delivery_type text not null default 'authenticated',
  cloudinary_bytes bigint,
  video_duration_sec numeric(6, 2),
  video_width integer,
  video_height integer,
  cloudinary_delete_after timestamptz,
  cloudinary_deleted_at timestamptz,
  cloudinary_delete_attempts integer not null default 0,
  cloudinary_delete_error text,

  -- Scheduling & publishing state machine
  status text not null default 'uploading',
  scheduled_for timestamptz,
  next_attempt_at timestamptz,
  locked_at timestamptz,
  attempts integer not null default 0,
  max_attempts integer not null default 5,
  ig_container_id text,
  publish_started_at timestamptz,

  -- Permanent Instagram publication record
  ig_media_id text,
  permalink text,
  published_at timestamptz,
  published_reel_id uuid references public.instagram_reels (id) on delete set null,
  last_error text,
  error_code text,

  -- Affiliate product & comment-to-DM automation mapping
  product_id uuid references public.products (id) on delete restrict,
  affiliate_link_id uuid,
  auto_enable_automation boolean not null default false,
  automation_name text,
  trigger_keywords text[] not null default '{}'::text[],
  match_mode text not null default 'contains_word',
  public_reply_template text,
  private_reply_template text,
  automation_id uuid references public.automations (id) on delete set null,
  automation_activation_status text not null default 'not_requested',
  automation_activation_error text,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint scheduled_reels_cloudinary_public_id_key unique (cloudinary_public_id),
  constraint scheduled_reels_ig_media_id_key unique (ig_media_id),
  constraint scheduled_reels_affiliate_link_product_fkey
    foreign key (affiliate_link_id, product_id)
    references public.affiliate_links (id, product_id)
    on delete restrict,
  constraint scheduled_reels_status_valid check (
    status in (
      'uploading',
      'draft',
      'scheduled',
      'creating_container',
      'processing',
      'publishing',
      'published',
      'failed',
      'unknown',
      'cancelled'
    )
  ),
  constraint scheduled_reels_title_length check (
    title is null or char_length(btrim(title)) between 1 and 120
  ),
  constraint scheduled_reels_caption_length check (
    caption is null or char_length(caption) <= 2200
  ),
  constraint scheduled_reels_hashtags_count check (cardinality(hashtags) <= 30),
  constraint scheduled_reels_thumb_offset_nonnegative check (
    thumb_offset_ms is null or thumb_offset_ms >= 0
  ),
  constraint scheduled_reels_cloudinary_resource_type_valid check (
    cloudinary_resource_type = 'video'
  ),
  constraint scheduled_reels_cloudinary_format_valid check (
    cloudinary_format is null or cloudinary_format in ('mp4', 'mov')
  ),
  constraint scheduled_reels_cloudinary_delivery_type_valid check (
    cloudinary_delivery_type in ('authenticated', 'upload')
  ),
  constraint scheduled_reels_cloudinary_bytes_positive check (
    cloudinary_bytes is null or (cloudinary_bytes > 0 and cloudinary_bytes <= 104857600)
  ),
  constraint scheduled_reels_video_duration_valid check (
    video_duration_sec is null or (video_duration_sec > 0 and video_duration_sec <= 900)
  ),
  constraint scheduled_reels_dimensions_valid check (
    (video_width is null or video_width > 0)
    and (video_height is null or video_height > 0)
  ),
  constraint scheduled_reels_ig_media_id_format check (
    ig_media_id is null or ig_media_id ~ '^[0-9_]{1,64}$'
  ),
  constraint scheduled_reels_ig_container_id_format check (
    ig_container_id is null or ig_container_id ~ '^[0-9_]{1,64}$'
  ),
  constraint scheduled_reels_permalink_format check (
    permalink is null or permalink ~ '^https://(www\.)?instagram\.com/'
  ),
  constraint scheduled_reels_published_requires_id check (
    status <> 'published' or (ig_media_id is not null and published_at is not null)
  ),
  constraint scheduled_reels_delete_after_safe check (
    published_at is null
    or cloudinary_delete_after is null
    or cloudinary_delete_after >= published_at + interval '24 hours'
  ),
  constraint scheduled_reels_match_mode_valid check (
    match_mode in ('exact', 'contains', 'contains_word')
  ),
  constraint scheduled_reels_automation_name_length check (
    automation_name is null or char_length(btrim(automation_name)) between 1 and 120
  ),
  constraint scheduled_reels_keywords_count check (cardinality(trigger_keywords) <= 25),
  constraint scheduled_reels_public_reply_length check (
    public_reply_template is null or char_length(public_reply_template) <= 2200
  ),
  constraint scheduled_reels_private_reply_length check (
    private_reply_template is null or char_length(private_reply_template) <= 1000
  ),
  constraint scheduled_reels_automation_activation_status_valid check (
    automation_activation_status in ('not_requested', 'pending', 'active', 'failed_guard')
  ),
  constraint scheduled_reels_error_lengths check (
    (last_error is null or char_length(last_error) <= 2000)
    and (cloudinary_delete_error is null or char_length(cloudinary_delete_error) <= 1000)
    and (automation_activation_error is null or char_length(automation_activation_error) <= 1000)
  )
);

comment on table public.scheduled_reels is
  'DealKhoj Content Studio: scheduled and published Instagram Reels, temporary Cloudinary staging metadata, and permanent publication/automation history.';
comment on column public.scheduled_reels.cloudinary_delete_after is
  'Earliest time the temporary Cloudinary video may be deleted. For published reels, always >= published_at + 24 hours.';
comment on column public.scheduled_reels.publish_started_at is
  'Set immediately before POST /{ig-user-id}/media_publish so a worker crash never double-publishes blindly.';

create trigger set_updated_at
  before update on public.scheduled_reels
  for each row execute function public.set_updated_at();

create index scheduled_reels_due_idx
  on public.scheduled_reels (status, coalesce(next_attempt_at, scheduled_for))
  where status in ('scheduled', 'creating_container', 'processing', 'unknown');

create index scheduled_reels_cleanup_idx
  on public.scheduled_reels (cloudinary_delete_after)
  where cloudinary_public_id is not null and cloudinary_deleted_at is null;

create index scheduled_reels_account_created_idx
  on public.scheduled_reels (instagram_account_id, created_at desc);

create index scheduled_reels_published_reel_idx
  on public.scheduled_reels (published_reel_id)
  where published_reel_id is not null;

-- -----------------------------------------------------------------------------
-- 2. reel_publish_logs (permanent audit trail per scheduled reel)
-- -----------------------------------------------------------------------------
create table public.reel_publish_logs (
  id uuid primary key default gen_random_uuid(),
  scheduled_reel_id uuid not null references public.scheduled_reels (id) on delete cascade,
  step text not null,
  status text not null default 'info',
  message text not null,
  details jsonb,
  created_at timestamptz not null default now(),

  constraint reel_publish_logs_step_valid check (
    step in (
      'upload_started',
      'upload_verified',
      'scheduled',
      'container_created',
      'processing_poll',
      'publish_started',
      'published',
      'automation_activated',
      'automation_failed',
      'publish_failed',
      'publish_unknown',
      'cancelled',
      'cloudinary_deleted',
      'cloudinary_delete_failed'
    )
  ),
  constraint reel_publish_logs_status_valid check (
    status in ('info', 'ok', 'warning', 'error')
  ),
  constraint reel_publish_logs_message_length check (char_length(message) <= 1000),
  constraint reel_publish_logs_details_object check (
    details is null or (jsonb_typeof(details) = 'object' and pg_column_size(details) <= 8192)
  )
);

comment on table public.reel_publish_logs is
  'Permanent step-by-step publishing, automation activation, and Cloudinary cleanup logs for scheduled_reels.';

create index reel_publish_logs_reel_created_idx
  on public.reel_publish_logs (scheduled_reel_id, created_at desc);

-- -----------------------------------------------------------------------------
-- 3. RLS & privileges: admins only (worker transitions via service_role RPCs)
-- -----------------------------------------------------------------------------
alter table public.scheduled_reels enable row level security;
alter table public.reel_publish_logs enable row level security;

revoke all on table public.scheduled_reels, public.reel_publish_logs from anon, authenticated;
grant select, insert, update, delete on table public.scheduled_reels to authenticated;
grant select on table public.reel_publish_logs to authenticated;
grant all on table public.scheduled_reels, public.reel_publish_logs to service_role;

create policy "Admins manage scheduled reels"
  on public.scheduled_reels for all
  to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

create policy "Admins read reel publish logs"
  on public.reel_publish_logs for select
  to authenticated
  using ((select private.is_admin()));

-- -----------------------------------------------------------------------------
-- 4. Worker RPCs (service_role only)
-- -----------------------------------------------------------------------------
create function public.record_reel_publish_log(
  p_scheduled_reel_id uuid,
  p_step text,
  p_status text,
  p_message text,
  p_details jsonb default null
)
returns void
language sql
set search_path = ''
as $$
  insert into public.reel_publish_logs (scheduled_reel_id, step, status, message, details)
  values (p_scheduled_reel_id, p_step, p_status, left(p_message, 1000), p_details);
$$;

-- Claims due scheduled reels safely using FOR UPDATE SKIP LOCKED.
-- * Enforces a missed-schedule window (default 6h) so paused projects never
--   burst-publish stale reels when restored.
-- * Reclaims timed-out `processing` / `creating_container` leases safely.
-- * A worker crash during `publishing` moves the reel to `unknown` so the next
--   run checks container status instead of blindly calling media_publish twice.
create function public.claim_scheduled_reels(
  p_limit integer default 3,
  p_lock_timeout interval default interval '5 minutes',
  p_missed_window interval default interval '6 hours'
)
returns setof public.scheduled_reels
language plpgsql
set search_path = ''
as $$
declare
  v_row public.scheduled_reels;
begin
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

  -- 2. Hold overdue `scheduled` reels past the missed-schedule window.
  for v_row in
    select * from public.scheduled_reels r
    where r.status = 'scheduled'
      and r.ig_container_id is null
      and r.scheduled_for is not null
      and r.scheduled_for < now() - p_missed_window
    for update skip locked
  loop
    update public.scheduled_reels
    set status = 'failed',
        locked_at = null,
        error_code = 'missed_schedule_window',
        last_error = 'Scheduled publish time was missed by more than 6 hours. Reschedule or click Publish Now.'
    where id = v_row.id;
    perform public.record_reel_publish_log(
      v_row.id,
      'publish_failed',
      'warning',
      'Held automatically because scheduled time was missed by more than 6 hours.'
    );
  end loop;

  -- 3. Claim due rows for processing.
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

-- Called immediately before POST /{ig-user-id}/media_publish.
create function public.begin_reel_publish(p_id uuid, p_attempt integer)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  update public.scheduled_reels
  set status = 'publishing',
      publish_started_at = now(),
      locked_at = now(),
      attempts = greatest(attempts, p_attempt)
  where id = p_id
    and status in ('processing', 'unknown')
    and ig_media_id is null
    and ig_container_id is not null;
  if not found then
    return false;
  end if;
  perform public.record_reel_publish_log(
    p_id,
    'publish_started',
    'info',
    'Sending media_publish request to Instagram.'
  );
  return true;
end;
$$;

-- Atomically records a verified published Reel:
-- 1. Upserts into public.instagram_reels (preserves any existing row by ig_media_id)
-- 2. Marks scheduled_reels as published and schedules Cloudinary delete for published_at + 24h
-- 3. Activates the linked comment-to-DM automation (guard failures never roll back publication)
create function public.record_reel_published(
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
  v_delete_after timestamptz := v_published_at + interval '24 hours';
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

  -- Upsert permanent reel record into instagram_reels so automations & polling pick it up immediately.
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

  -- Activate comment-to-DM automation if requested (never abort publish on guard errors).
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
        name,
        reel_id,
        product_id,
        affiliate_link_id,
        trigger_type,
        trigger_keywords,
        match_mode,
        public_reply_template,
        private_reply_template,
        is_enabled
      )
      values (
        left(v_name, 120),
        v_reel_id,
        v_sched.product_id,
        v_sched.affiliate_link_id,
        'comment',
        v_sched.trigger_keywords,
        v_sched.match_mode,
        v_sched.public_reply_template,
        v_sched.private_reply_template,
        true
      )
      returning id into v_automation_id;
      v_auto_status := 'active';
      perform public.record_reel_publish_log(
        p_scheduled_reel_id,
        'automation_activated',
        'ok',
        'Comment-to-DM automation created and enabled automatically.',
        jsonb_build_object('automation_id', v_automation_id, 'reel_id', v_reel_id)
      );
    exception when others then
      v_auto_status := 'failed_guard';
      v_auto_error := left(SQLERRM, 1000);
      -- Save as paused when possible so admin can fix & enable in one click.
      begin
        insert into public.automations (
          name,
          reel_id,
          product_id,
          affiliate_link_id,
          trigger_type,
          trigger_keywords,
          match_mode,
          public_reply_template,
          private_reply_template,
          is_enabled
        )
        values (
          left(v_name, 120),
          v_reel_id,
          v_sched.product_id,
          v_sched.affiliate_link_id,
          'comment',
          v_sched.trigger_keywords,
          v_sched.match_mode,
          v_sched.public_reply_template,
          v_sched.private_reply_template,
          false
        )
        returning id into v_automation_id;
      exception when others then
        v_automation_id := null;
      end;
      perform public.record_reel_publish_log(
        p_scheduled_reel_id,
        'automation_failed',
        'warning',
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
    p_scheduled_reel_id,
    'published',
    'ok',
    'Reel published on Instagram. Cloudinary video scheduled for cleanup after 24 hours.',
    jsonb_build_object(
      'ig_media_id', p_ig_media_id,
      'reel_id', v_reel_id,
      'cloudinary_delete_after', v_delete_after
    )
  );

  return query select v_reel_id, v_automation_id, v_auto_status;
end;
$$;

-- Lists Cloudinary videos eligible for deletion:
-- 1. Published reels strictly >= 24h after verified publication
-- 2. Cancelled reels with a staging video
-- 3. Abandoned uploading rows older than 24h
create function public.list_cloudinary_videos_for_cleanup(p_limit integer default 10)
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
    and (
      (
        r.status = 'published'
        and r.ig_media_id is not null
        and r.published_at is not null
        and r.published_at + interval '24 hours' <= now()
        and (r.cloudinary_delete_after is null or r.cloudinary_delete_after <= now())
      )
      or (
        r.status = 'cancelled'
        and (r.cloudinary_delete_after is null or r.cloudinary_delete_after <= now())
      )
      or (
        r.status = 'uploading'
        and r.created_at <= now() - interval '24 hours'
      )
    )
  order by coalesce(r.cloudinary_delete_after, r.created_at) asc
  limit least(greatest(coalesce(p_limit, 10), 1), 50);
$$;

create function public.record_cloudinary_video_cleanup(
  p_id uuid,
  p_deleted boolean,
  p_error text default null
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_deleted then
    update public.scheduled_reels
    set cloudinary_deleted_at = now(),
        cloudinary_delete_attempts = cloudinary_delete_attempts + 1,
        cloudinary_delete_error = null,
        status = case when status = 'uploading' then 'cancelled' else status end
    where id = p_id;
    perform public.record_reel_publish_log(
      p_id,
      'cloudinary_deleted',
      'ok',
      'Temporary Cloudinary video deleted; Instagram media ID and history preserved permanently.'
    );
  else
    update public.scheduled_reels
    set cloudinary_delete_attempts = cloudinary_delete_attempts + 1,
        cloudinary_delete_error = left(coalesce(p_error, 'Cloudinary destroy failed'), 1000)
    where id = p_id;
    perform public.record_reel_publish_log(
      p_id,
      'cloudinary_delete_failed',
      'warning',
      left('Failed to delete temporary Cloudinary video: ' || coalesce(p_error, 'unknown error'), 1000)
    );
  end if;
end;
$$;

do $$
declare
  fn regprocedure;
begin
  foreach fn in array array[
    'public.record_reel_publish_log(uuid, text, text, text, jsonb)',
    'public.claim_scheduled_reels(integer, interval, interval)',
    'public.begin_reel_publish(uuid, integer)',
    'public.record_reel_published(uuid, text, text, timestamptz, text)',
    'public.list_cloudinary_videos_for_cleanup(integer)',
    'public.record_cloudinary_video_cleanup(uuid, boolean, text)'
  ]::regprocedure[]
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Cron pre-checks (zero Edge Function calls when idle)
-- -----------------------------------------------------------------------------
create function private.run_reel_publisher()
returns boolean
language plpgsql
set search_path = ''
as $$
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

create function private.run_reel_video_cleanup()
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  if not exists (select 1 from public.list_cloudinary_videos_for_cleanup(1)) then
    return false;
  end if;
  perform private.call_edge_function('cleanup-reel-videos');
  return true;
end;
$$;

revoke all on function private.run_reel_publisher() from public, anon, authenticated, service_role;
revoke all on function private.run_reel_video_cleanup() from public, anon, authenticated, service_role;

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
  perform cron.schedule('publish-scheduled-reels', '* * * * *', 'select private.run_reel_publisher()');
  perform cron.schedule('cleanup-reel-videos', '0 * * * *', 'select private.run_reel_video_cleanup()');
  perform cron.schedule('refresh-instagram-token', '30 21 * * *', 'select private.run_token_refresh()');
  perform cron.schedule('purge-webhook-events', '15 21 * * *', 'select private.run_cleanup()');
end;
$$;
