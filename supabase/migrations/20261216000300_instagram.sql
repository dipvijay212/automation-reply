-- =============================================================================
-- Instagram: accounts, tokens (private), reels and automations
--
-- Access tokens live in private.instagram_tokens, outside the exposed `public`
-- schema, readable only by the service role (Edge Functions / server code).
-- They are never returned to the browser, even to the admin.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- instagram_accounts (no secrets here)
-- -----------------------------------------------------------------------------
create table public.instagram_accounts (
  id uuid primary key default gen_random_uuid(),
  ig_user_id text not null,
  username text not null,
  display_name text,
  profile_picture_url text,
  account_type text,
  is_active boolean not null default true,
  token_expires_at timestamptz,
  connected_at timestamptz not null default now(),
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint instagram_accounts_ig_user_id_key unique (ig_user_id),
  constraint instagram_accounts_ig_user_id_format check (ig_user_id ~ '^[0-9]{1,32}$'),
  constraint instagram_accounts_username_format check (username ~ '^[A-Za-z0-9._]{1,30}$'),
  constraint instagram_accounts_display_name_length check (
    display_name is null or char_length(display_name) <= 100
  ),
  constraint instagram_accounts_picture_https check (
    profile_picture_url is null or profile_picture_url ~ '^https://'
  ),
  constraint instagram_accounts_account_type_valid check (
    account_type is null or account_type in ('BUSINESS', 'MEDIA_CREATOR')
  )
);

comment on table public.instagram_accounts is 'Connected Instagram professional accounts. Tokens are stored in private.instagram_tokens.';
comment on column public.instagram_accounts.ig_user_id is 'Instagram professional account ID from the Graph API.';
comment on column public.instagram_accounts.token_expires_at is 'Copy of the token expiry for UI warnings; the token itself is private.';

create trigger set_updated_at
  before update on public.instagram_accounts
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- private.instagram_tokens: service role only
-- -----------------------------------------------------------------------------
create table private.instagram_tokens (
  instagram_account_id uuid primary key
    references public.instagram_accounts (id) on delete cascade,
  access_token text not null,
  token_type text not null default 'long_lived',
  scopes text[] not null default '{}'::text[],
  expires_at timestamptz,
  refreshed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint instagram_tokens_access_token_length check (char_length(access_token) between 20 and 4096),
  constraint instagram_tokens_token_type_valid check (token_type in ('short_lived', 'long_lived'))
);

comment on table private.instagram_tokens is 'Instagram access tokens. Service role only; never exposed through the Data API.';

create trigger set_updated_at
  before update on private.instagram_tokens
  for each row execute function public.set_updated_at();

alter table private.instagram_tokens enable row level security;
-- No policies: only roles with BYPASSRLS (service_role) can read or write.
revoke all on table private.instagram_tokens from public, anon, authenticated;
grant select, insert, update, delete on table private.instagram_tokens to service_role;

-- -----------------------------------------------------------------------------
-- instagram_reels (reels and other media synced from the Graph API)
-- -----------------------------------------------------------------------------
create table public.instagram_reels (
  id uuid primary key default gen_random_uuid(),
  instagram_account_id uuid not null references public.instagram_accounts (id) on delete cascade,
  ig_media_id text not null,
  caption text,
  thumbnail_url text,
  permalink text,
  published_at timestamptz,
  media_type text not null default 'REELS',
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint instagram_reels_ig_media_id_key unique (ig_media_id),
  constraint instagram_reels_ig_media_id_format check (ig_media_id ~ '^[0-9_]{1,64}$'),
  constraint instagram_reels_caption_length check (caption is null or char_length(caption) <= 2200),
  constraint instagram_reels_thumbnail_https check (thumbnail_url is null or thumbnail_url ~ '^https://'),
  constraint instagram_reels_permalink_format check (
    permalink is null or permalink ~ '^https://(www\.)?instagram\.com/'
  ),
  constraint instagram_reels_media_type_valid check (
    media_type in ('REELS', 'VIDEO', 'IMAGE', 'CAROUSEL_ALBUM')
  )
);

comment on table public.instagram_reels is 'Reels and posts synced from Instagram that automations can target.';
comment on column public.instagram_reels.thumbnail_url is 'Instagram CDN URL. These expire; refresh on sync rather than relying on them long-term.';

create trigger set_updated_at
  before update on public.instagram_reels
  for each row execute function public.set_updated_at();

create index instagram_reels_account_published_idx
  on public.instagram_reels (instagram_account_id, published_at desc);

-- -----------------------------------------------------------------------------
-- automations
-- -----------------------------------------------------------------------------
create table public.automations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  reel_id uuid references public.instagram_reels (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete restrict,
  affiliate_link_id uuid not null,
  trigger_type text not null default 'comment',
  trigger_keywords text[] not null,
  match_mode text not null default 'contains_word',
  public_reply_template text,
  private_reply_template text,
  is_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- The link must belong to the automation's product.
  constraint automations_affiliate_link_product_fkey
    foreign key (affiliate_link_id, product_id)
    references public.affiliate_links (id, product_id)
    on delete restrict,
  constraint automations_name_length check (char_length(btrim(name)) between 1 and 120),
  constraint automations_trigger_type_valid check (trigger_type in ('comment', 'dm')),
  constraint automations_match_mode_valid check (match_mode in ('exact', 'contains', 'contains_word')),
  constraint automations_keywords_count check (cardinality(trigger_keywords) between 1 and 25),
  constraint automations_has_reply check (
    public_reply_template is not null or private_reply_template is not null
  ),
  -- Instagram limits: comments 2200 characters, DMs 1000.
  constraint automations_public_reply_length check (
    public_reply_template is null or char_length(public_reply_template) between 1 and 2200
  ),
  constraint automations_private_reply_length check (
    private_reply_template is null or char_length(private_reply_template) between 1 and 1000
  ),
  constraint automations_public_reply_needs_comment check (
    trigger_type = 'comment' or public_reply_template is null
  )
);

comment on table public.automations is 'Keyword rules: when a comment/DM matches, reply publicly and/or privately with the affiliate link.';
comment on column public.automations.reel_id is 'Target reel. NULL = applies to all media of the account.';
comment on column public.automations.match_mode is 'exact: whole text equals a keyword; contains: substring; contains_word: whole-word match.';
comment on column public.automations.trigger_keywords is 'Normalised on write: NFKC, lowercase, trimmed, single-spaced, de-duplicated.';

-- Normalise keywords to match src/lib/utils/keywords.ts (normalizeKeyword).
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
      select lower(regexp_replace(btrim(normalize(raw, NFKC)), '\s+', ' ', 'g')) as k, ord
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

revoke all on function private.normalize_automation_keywords() from public, anon, authenticated;

create trigger normalize_trigger_keywords
  before insert or update of trigger_keywords on public.automations
  for each row execute function private.normalize_automation_keywords();

create trigger set_updated_at
  before update on public.automations
  for each row execute function public.set_updated_at();

create index automations_reel_enabled_idx on public.automations (reel_id) where is_enabled;
create index automations_product_id_idx on public.automations (product_id);
create index automations_affiliate_link_idx on public.automations (affiliate_link_id, product_id);

-- -----------------------------------------------------------------------------
-- Privileges and RLS: admins only
-- -----------------------------------------------------------------------------
alter table public.instagram_accounts enable row level security;
alter table public.instagram_reels enable row level security;
alter table public.automations enable row level security;

revoke all on table public.instagram_accounts, public.instagram_reels, public.automations
  from anon, authenticated;
grant select, insert, update, delete
  on table public.instagram_accounts, public.instagram_reels, public.automations
  to authenticated;
grant all on table public.instagram_accounts, public.instagram_reels, public.automations
  to service_role;

create policy "Admins manage instagram accounts"
  on public.instagram_accounts for all
  to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

create policy "Admins manage instagram reels"
  on public.instagram_reels for all
  to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

create policy "Admins manage automations"
  on public.automations for all
  to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));
