-- =============================================================================
-- Automation builder
--
-- * Text is compared without case, extra spaces or punctuation.
-- * Two active automations on one post can't share a trigger.
-- * Archived automations keep their history and can't be active.
-- =============================================================================
alter table public.automations
  add column archived_at timestamptz,
  add constraint automations_archived_not_enabled check (archived_at is null or not is_enabled);
comment on column public.automations.archived_at is 'Retired by the admin. Kept, because queue entries and logs refer to it.';

create index automations_list_idx on public.automations (created_at desc) where archived_at is null;

-- -----------------------------------------------------------------------------
-- Matching. Keep in sync with src/lib/utils/keywords.ts.
-- -----------------------------------------------------------------------------
create function private.normalize_match_text(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select btrim(regexp_replace(
    translate(
      -- Apostrophes and invisible characters vanish: "what's" equals "whats".
      regexp_replace(
        lower(normalize(p_text, NFKC)),
        E'[\'\u2018\u2019\u200B-\u200D\u2060\uFE0E\uFE0F\uFEFF]', '', 'g'
      ),
      -- Other punctuation separates words. Currency signs, + and emoji stay.
      '!"#%&()*,-./:;?@[\]^_`{|}~“”„«»‹›‐‑‒–—―•·¡¿′।॥、。',
      repeat(' ', 48)
    ),
    '\s+', ' ', 'g'
  ));
$$;

-- All arguments normalised. Words are separated by single spaces.
create function private.keyword_matches(p_text text, p_keyword text, p_mode text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case p_mode
    when 'exact' then p_text = p_keyword
    when 'contains' then position(p_keyword in p_text) > 0
    else position(' ' || p_keyword || ' ' in ' ' || p_text || ' ') > 0
  end;
$$;

revoke all on function private.normalize_match_text(text) from public, anon;
revoke all on function private.keyword_matches(text, text, text) from public, anon;
grant execute on function private.normalize_match_text(text) to authenticated, service_role;
grant execute on function private.keyword_matches(text, text, text) to authenticated, service_role;

create or replace function private.normalize_automation_keywords()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  normalized text[];
begin
  select coalesce(array_agg(k order by first_ord), '{}'::text[])
  into normalized
  from (
    select k, min(ord) as first_ord
    from (
      select private.normalize_match_text(raw) as k, ord
      from unnest(new.trigger_keywords) with ordinality as t(raw, ord)
      where raw is not null
    ) cleaned
    where k <> ''
    group by k
  ) deduped;

  if exists (select 1 from unnest(normalized) as k where char_length(k) > 50) then
    raise exception 'Each trigger keyword must be at most 50 characters'
      using errcode = 'check_violation';
  end if;

  new.trigger_keywords := normalized;
  return new;
end;
$$;
comment on column public.automations.trigger_keywords is 'Normalised on write by private.normalize_match_text() and de-duplicated.';

-- -----------------------------------------------------------------------------
-- Existing rows: {{link}} is now called {{affiliate_url}}
-- -----------------------------------------------------------------------------
alter table public.automations disable trigger guard_automation_channel;
update public.automations
set trigger_keywords = trigger_keywords,
    public_reply_template = regexp_replace(public_reply_template, '\{\{\s*link\s*\}\}', '{{affiliate_url}}', 'gi'),
    private_reply_template = regexp_replace(private_reply_template, '\{\{\s*link\s*\}\}', '{{affiliate_url}}', 'gi');
alter table public.automations enable trigger guard_automation_channel;

-- -----------------------------------------------------------------------------
-- Rules for active automations. The app explains them; these can't be bypassed.
--   DK010  private reply, but the link isn't usable on instagram_dm
--   DK011  a link in the public comment reply (comments aren't a channel)
--   DK012  another active automation on the post reacts to the same comment
--   DK013  a typed-in link in the private reply, which would skip DK010
--   DK014  the product is archived
-- Switching an automation off is always possible.
-- -----------------------------------------------------------------------------
create or replace function private.guard_automation_channel()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not new.is_enabled then
    return new;
  end if;
  if new.public_reply_template ~* '(\{\{\s*(link|affiliate_url)\s*\}\}|https?:|www\.)' then
    raise exception 'links cannot be posted in public comments' using errcode = 'DK011';
  end if;
  if new.private_reply_template ~* '(https?:|www\.)' then
    raise exception 'use the affiliate_url variable instead of a typed-in link' using errcode = 'DK013';
  end if;
  if new.private_reply_template is not null
    and not private.affiliate_link_allowed(new.affiliate_link_id, 'instagram_dm') then
    raise exception 'the affiliate link is not approved for Instagram DM' using errcode = 'DK010';
  end if;
  return new;
end;
$$;

create function private.validate_active_automation()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_other text;
begin
  if not new.is_enabled then
    return new;
  end if;
  if exists (select 1 from public.products p where p.id = new.product_id and p.archived_at is not null) then
    raise exception 'the product is archived' using errcode = 'DK014';
  end if;
  if new.reel_id is null then
    return new;
  end if;

  -- Two activations at once can't both miss each other.
  perform pg_advisory_xact_lock(hashtext('automations:' || new.reel_id::text));
  -- One keyword, sent as a comment, would trigger both.
  select a.name into v_other
  from public.automations a
  where a.reel_id = new.reel_id and a.id <> new.id and a.is_enabled
    and a.trigger_type = new.trigger_type
    and exists (
      select 1 from unnest(new.trigger_keywords) as mine, unnest(a.trigger_keywords) as theirs
      where private.keyword_matches(mine, theirs, a.match_mode)
        or private.keyword_matches(theirs, mine, new.match_mode)
    )
  limit 1;
  if found then
    raise exception 'conflicts with another active automation' using errcode = 'DK012', detail = v_other;
  end if;
  return new;
end;
$$;
revoke all on function private.validate_active_automation() from public, anon, authenticated;

-- Triggers run by name: after normalize_trigger_keywords.
create trigger validate_active_automation
  before insert or update of is_enabled, reel_id, product_id, trigger_keywords, match_mode, trigger_type
  on public.automations
  for each row execute function private.validate_active_automation();

-- Archived automations no longer count on the Reels page.
create or replace function public.search_instagram_media(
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
    from public.automations x where x.reel_id = r.id and x.archived_at is null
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
