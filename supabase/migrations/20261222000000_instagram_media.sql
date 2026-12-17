-- =============================================================================
-- Reel and post management
--
-- * instagram_reels holds every post type. Only details and Meta's own links
--   are stored, never the image or video files.
-- * A sync never deletes rows. Media that Instagram stops returning is marked
--   'missing', so automations and their history stay intact.
-- * The admin may change only a post's product; the sync writes the rest.
-- =============================================================================

alter table public.instagram_reels
  add column media_product_type text,
  add column media_url text,
  add column is_comment_enabled boolean,
  add column product_id uuid references public.products (id) on delete set null,
  add column missing_since timestamptz;

-- 'REELS' was stored as a media type; Meta reports it as a product type.
alter table public.instagram_reels drop constraint instagram_reels_media_type_valid;
update public.instagram_reels
set media_type = 'VIDEO', media_product_type = 'REELS'
where media_type = 'REELS';
alter table public.instagram_reels
  alter column media_type drop default,
  add constraint instagram_reels_media_type_valid check (
    media_type in ('VIDEO', 'IMAGE', 'CAROUSEL_ALBUM')
  ),
  add constraint instagram_reels_media_product_type_valid check (
    media_product_type is null or media_product_type in ('AD', 'FEED', 'STORY', 'REELS')
  ),
  add constraint instagram_reels_media_url_https check (media_url is null or media_url ~ '^https://');

comment on column public.instagram_reels.media_url is 'Meta''s link to the file, when provided. The file itself is never copied.';
comment on column public.instagram_reels.missing_since is 'When a complete sync first stopped returning this post: deleted, archived or no longer accessible. Cleared if it comes back.';

create index instagram_reels_product_idx on public.instagram_reels (product_id);

-- Deleting a post used to delete its automations. "set null" would be worse:
-- an automation without a post applies to all posts.
alter table public.automations
  drop constraint automations_reel_id_fkey,
  add constraint automations_reel_id_fkey
    foreign key (reel_id) references public.instagram_reels (id) on delete restrict;

revoke insert, update, delete on table public.instagram_reels from authenticated;
grant update (product_id) on table public.instagram_reels to authenticated;

-- -----------------------------------------------------------------------------
-- Sync state, one row per account
-- -----------------------------------------------------------------------------
create table public.instagram_media_sync (
  instagram_account_id uuid primary key references public.instagram_accounts (id) on delete cascade,
  run_id uuid not null default gen_random_uuid(),
  status text not null default 'running',
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  last_completed_at timestamptz,
  fetched_count integer not null default 0,
  missing_count integer not null default 0,
  captions_available boolean not null default true,
  error text,
  retry_at timestamptz,
  requested_by uuid references public.profiles (id) on delete set null,

  constraint instagram_media_sync_status_valid check (
    status in ('running', 'completed', 'partial', 'failed')
  ),
  constraint instagram_media_sync_error_length check (char_length(error) <= 1000)
);
comment on table public.instagram_media_sync is 'Latest media sync per account. completed = every page was read; partial = stopped early, newest posts saved.';
comment on column public.instagram_media_sync.retry_at is 'No sync may start before this time (Meta rate limit).';

alter table public.instagram_media_sync enable row level security;
revoke all on table public.instagram_media_sync from anon, authenticated;
grant select on table public.instagram_media_sync to authenticated;
grant all on table public.instagram_media_sync to service_role;
create policy "Admins read instagram media sync"
  on public.instagram_media_sync for select to authenticated
  using ((select private.is_admin()));

-- Starts a run, or says why not: running, rate_limited or recent.
-- A run that hasn't finished after 5 minutes was killed and can be replaced.
create function public.begin_instagram_media_sync(p_account_id uuid, p_user_id uuid)
returns table (run_id uuid, blocked text, retry_at timestamptz)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_state public.instagram_media_sync;
  v_run uuid := gen_random_uuid();
begin
  insert into public.instagram_media_sync (instagram_account_id, run_id, requested_by)
  values (p_account_id, v_run, p_user_id)
  on conflict (instagram_account_id) do nothing;
  if found then
    return query select v_run, null::text, null::timestamptz;
    return;
  end if;

  select * into v_state from public.instagram_media_sync s
  where s.instagram_account_id = p_account_id for update;

  if v_state.status = 'running' and v_state.started_at > now() - interval '5 minutes' then
    return query select null::uuid, 'running'::text, null::timestamptz;
  elsif v_state.retry_at > now() then
    return query select null::uuid, 'rate_limited'::text, v_state.retry_at;
  elsif v_state.status = 'completed' and v_state.finished_at > now() - interval '1 minute' then
    return query select null::uuid, 'recent'::text, v_state.finished_at + interval '1 minute';
  else
    update public.instagram_media_sync s
    set run_id = v_run, status = 'running', started_at = now(), finished_at = null,
        fetched_count = 0, missing_count = 0, error = null, retry_at = null,
        requested_by = p_user_id
    where s.instagram_account_id = p_account_id;
    return query select v_run, null::text, null::timestamptz;
  end if;
end;
$$;

-- Inserts or updates one page. The product link is never touched. Without
-- p_has_captions, stored captions are kept. With a run ID, returns false when
-- that run was replaced or the account was disconnected.
create function public.save_instagram_media(
  p_account_id uuid,
  p_run_id uuid,
  p_items jsonb,
  p_has_captions boolean
)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  if p_run_id is not null then
    update public.instagram_media_sync s
    set fetched_count = s.fetched_count + jsonb_array_length(p_items)
    from public.instagram_accounts a
    where s.instagram_account_id = p_account_id and s.run_id = p_run_id and s.status = 'running'
      and a.id = s.instagram_account_id and a.is_active;
    if not found then
      return false;
    end if;
  end if;

  insert into public.instagram_reels as r
    (instagram_account_id, ig_media_id, caption, media_type, media_product_type, thumbnail_url,
     media_url, permalink, published_at, is_comment_enabled, last_synced_at)
  select distinct on (i.ig_media_id)
    p_account_id, i.ig_media_id, i.caption, i.media_type, i.media_product_type, i.thumbnail_url,
    i.media_url, i.permalink, i.published_at, i.is_comment_enabled, now()
  from jsonb_to_recordset(p_items) as i(
    ig_media_id text, caption text, media_type text, media_product_type text, thumbnail_url text,
    media_url text, permalink text, published_at timestamptz, is_comment_enabled boolean
  )
  on conflict (ig_media_id) do update
  set caption = case when p_has_captions then excluded.caption else r.caption end,
      media_type = excluded.media_type,
      media_product_type = coalesce(excluded.media_product_type, r.media_product_type),
      thumbnail_url = excluded.thumbnail_url,
      media_url = excluded.media_url,
      permalink = coalesce(excluded.permalink, r.permalink),
      published_at = coalesce(excluded.published_at, r.published_at),
      is_comment_enabled = excluded.is_comment_enabled,
      last_synced_at = excluded.last_synced_at,
      missing_since = null
  where r.instagram_account_id = excluded.instagram_account_id;

  return true;
end;
$$;

-- p_mark_missing only after every page was read. p_covers_from limits it to the
-- period Meta returned, because it lists at most the newest 10,000 posts.
create function public.finish_instagram_media_sync(
  p_run_id uuid,
  p_status text,
  p_error text,
  p_retry_at timestamptz,
  p_captions_available boolean,
  p_mark_missing boolean,
  p_covers_from timestamptz
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_state public.instagram_media_sync;
  v_missing integer := 0;
begin
  select s.* into v_state
  from public.instagram_media_sync s
  join public.instagram_accounts a on a.id = s.instagram_account_id and a.is_active
  where s.run_id = p_run_id and s.status = 'running'
  for update of s;
  if not found then
    update public.instagram_media_sync
    set status = 'failed', finished_at = now(), error = 'Instagram was disconnected during the sync.'
    where run_id = p_run_id and status = 'running';
    return;
  end if;

  if p_mark_missing then
    -- Meta's links stop working for removed posts, so don't keep them.
    update public.instagram_reels r
    set missing_since = now(), thumbnail_url = null, media_url = null
    where r.instagram_account_id = v_state.instagram_account_id
      and r.missing_since is null
      and (r.last_synced_at is null or r.last_synced_at < v_state.started_at)
      and (p_covers_from is null or r.published_at >= p_covers_from);
    get diagnostics v_missing = row_count;
  end if;

  update public.instagram_media_sync
  set status = p_status,
      finished_at = now(),
      last_completed_at = case when p_status = 'completed' then now() else last_completed_at end,
      missing_count = v_missing,
      captions_available = p_captions_available,
      error = left(p_error, 1000),
      retry_at = p_retry_at
  where run_id = p_run_id;
end;
$$;

do $$
declare
  fn regprocedure;
begin
  foreach fn in array array[
    'public.begin_instagram_media_sync(uuid, uuid)',
    'public.save_instagram_media(uuid, uuid, jsonb, boolean)',
    'public.finish_instagram_media_sync(uuid, text, text, timestamptz, boolean, boolean, timestamptz)'
  ]::regprocedure[]
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- Admin search (SECURITY INVOKER: RLS limits it to admins)
--
-- p_type:         reel, video (not a reel), image, carousel
-- p_automation:   enabled, disabled (has some, none enabled), none
-- p_availability: available, missing
-- p_sort:         published_desc (default), published_asc, synced_desc
-- -----------------------------------------------------------------------------
create function public.search_instagram_media(
  p_account_id uuid default null,
  p_query text default null,
  p_type text default null,
  p_product_id uuid default null,
  p_unlinked boolean default false,
  p_automation text default null,
  p_availability text default null,
  p_sort text default 'published_desc',
  p_limit integer default 25,
  p_offset integer default 0
)
returns table (
  id uuid,
  caption text,
  media_type text,
  media_product_type text,
  thumbnail_url text,
  media_url text,
  permalink text,
  published_at timestamptz,
  is_comment_enabled boolean,
  missing_since timestamptz,
  product_id uuid,
  product_name text,
  product_code text,
  product_archived_at timestamptz,
  enabled_automations integer,
  total_automations integer,
  total_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with params as (
    select
      nullif(btrim(p_query), '') as q,
      replace(replace(replace(btrim(coalesce(p_query, '')), '\', '\\'), '%', '\%'), '_', '\_') as pattern
  )
  select
    r.id, r.caption, r.media_type, r.media_product_type, r.thumbnail_url, r.media_url, r.permalink,
    r.published_at, r.is_comment_enabled, r.missing_since, r.product_id, p.name, p.product_code,
    p.archived_at, a.enabled, a.total, count(*) over ()
  from public.instagram_reels r
  cross join params
  left join public.products p on p.id = r.product_id
  cross join lateral (
    select count(*) filter (where x.is_enabled)::integer as enabled, count(*)::integer as total
    from public.automations x where x.reel_id = r.id
  ) a
  where
    (p_account_id is null or r.instagram_account_id = p_account_id)
    and (params.q is null
      or r.caption ilike '%' || params.pattern || '%'
      or r.permalink ilike '%' || params.pattern || '%'
      or p.name ilike '%' || params.pattern || '%'
      or p.product_code ilike '%' || params.pattern || '%')
    and case p_type
      when 'reel' then r.media_product_type = 'REELS'
      when 'video' then r.media_type = 'VIDEO' and r.media_product_type is distinct from 'REELS'
      when 'image' then r.media_type = 'IMAGE'
      when 'carousel' then r.media_type = 'CAROUSEL_ALBUM'
      else true
    end
    and (p_product_id is null or r.product_id = p_product_id)
    and (not coalesce(p_unlinked, false) or r.product_id is null)
    and case p_automation
      when 'enabled' then a.enabled > 0
      when 'disabled' then a.total > 0 and a.enabled = 0
      when 'none' then a.total = 0
      else true
    end
    and case p_availability
      when 'available' then r.missing_since is null
      when 'missing' then r.missing_since is not null
      else true
    end
  order by
    case when p_sort = 'published_asc' then r.published_at end asc nulls last,
    case when p_sort = 'synced_desc' then r.last_synced_at end desc nulls last,
    r.published_at desc nulls last,
    r.id
  limit least(greatest(coalesce(p_limit, 25), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
$$;
revoke all on function public.search_instagram_media(uuid, text, text, uuid, boolean, text, text, text, integer, integer) from public, anon;
grant execute on function public.search_instagram_media(uuid, text, text, uuid, boolean, text, text, text, integer, integer) to authenticated, service_role;
