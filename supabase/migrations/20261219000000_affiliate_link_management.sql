-- =============================================================================
-- Affiliate link management
--
-- * Promotion channels are OFF until an admin confirms that the affiliate
--   program permits them. Each confirmation is stamped with who and when in
--   `channel_approvals`, and a channel can't be enabled without one.
-- * Changing the retailer or network voids every confirmation: another
--   program has other terms. Changing a URL or the program voids the link's
--   verification.
-- * Links are used only on approved channels: the public catalogue needs
--   `public_page`, automations and the message queue need `instagram_dm`.
-- * URLs are stored exactly as entered. Nothing here generates or rewrites
--   affiliate links.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Columns
-- -----------------------------------------------------------------------------
alter table public.affiliate_links
  add column channel_approvals jsonb not null default '{}'::jsonb,
  add column verification_status text not null default 'unverified',
  add column last_verified_at timestamptz,
  add column notes text;

-- The old default allowed every channel, so existing values were never
-- confirmed by anyone. Reset them; audit_logs keeps the previous values.
alter table public.affiliate_links drop constraint affiliate_links_allowed_channels_valid;
alter table public.affiliate_links alter column allowed_channels set default '{}'::text[];
update public.affiliate_links set allowed_channels = '{}'::text[] where allowed_channels <> '{}'::text[];

alter table public.affiliate_links
  add constraint affiliate_links_allowed_channels_valid check (
    allowed_channels <@ array[
      'instagram_bio', 'instagram_story', 'instagram_dm', 'whatsapp', 'telegram', 'public_page'
    ]::text[]
  ),
  add constraint affiliate_links_channels_approved check (channel_approvals ?& allowed_channels),
  add constraint affiliate_links_verification_status_valid check (
    verification_status in ('unverified', 'verified', 'broken')
  ),
  add constraint affiliate_links_verified_has_date check (
    verification_status = 'unverified' or last_verified_at is not null
  ),
  add constraint affiliate_links_notes_length check (notes is null or char_length(notes) <= 2000);

comment on column public.affiliate_links.allowed_channels is
  'Enabled promotion channels: instagram_bio, instagram_story, instagram_dm, whatsapp, telegram, public_page. Each needs an entry in channel_approvals.';
comment on column public.affiliate_links.channel_approvals is
  'Per enabled channel: {"confirmed_at", "confirmed_by"}. Write {"confirmed": true} to confirm; a trigger stamps it.';
comment on column public.affiliate_links.verification_status is
  'unverified | verified | broken: result of the admin''s last manual check. Broken links are never promoted.';
comment on column public.affiliate_links.affiliate_url is
  'Generated on the affiliate platform and pasted by the admin. Stored verbatim: never add, remove or reorder parameters.';

create index affiliate_links_updated_at_idx on public.affiliate_links (updated_at desc);

-- -----------------------------------------------------------------------------
-- Guard: URL safety, channel confirmations, stale verification
-- -----------------------------------------------------------------------------
create or replace function private.guard_affiliate_link()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  -- https, a host without credentials ("user@"), no whitespace or backslashes.
  c_safe_url constant text := '^https://[^\s/?#@\\]+([/?#][^\s\\]*)?$';
  v_insert constant boolean := tg_op = 'INSERT';
  v_program_changed boolean := true;
  v_affiliate_changed boolean := true;
  v_original_changed boolean := true;
  v_old_approvals jsonb := '{}'::jsonb;
  v_approvals jsonb := '{}'::jsonb;
  v_channel text;
  v_value jsonb;
begin
  if not v_insert then
    v_program_changed := (new.retailer, new.affiliate_network)
      is distinct from (old.retailer, old.affiliate_network);
    v_affiliate_changed := new.affiliate_url is distinct from old.affiliate_url;
    v_original_changed := new.original_url is distinct from old.original_url;
    v_old_approvals := old.channel_approvals;
  end if;

  -- Only changed URLs are checked, so an older http link can still be deactivated.
  if (v_affiliate_changed and new.affiliate_url !~ c_safe_url)
    or (v_original_changed and new.original_url !~ c_safe_url) then
    raise exception 'affiliate_links_unsafe_url: links must be plain https URLs'
      using errcode = 'check_violation';
  end if;

  -- Keep approvals for enabled channels only. Anything that is neither a new
  -- confirmation nor an unchanged existing one is dropped, and the
  -- affiliate_links_channels_approved constraint then rejects the row.
  foreach v_channel in array new.allowed_channels loop
    v_value := new.channel_approvals -> v_channel;
    if v_value = '{"confirmed": true}'::jsonb then
      v_approvals := v_approvals || jsonb_build_object(
        v_channel, jsonb_build_object('confirmed_at', now(), 'confirmed_by', (select auth.uid()))
      );
    elsif not v_program_changed and v_value = v_old_approvals -> v_channel then
      v_approvals := v_approvals || jsonb_build_object(v_channel, v_value);
    end if;
  end loop;
  new.channel_approvals := v_approvals;

  -- A check of the old link says nothing about the new one.
  if not v_insert
    and (v_program_changed or v_affiliate_changed or v_original_changed)
    and new.last_verified_at is not distinct from old.last_verified_at then
    new.verification_status := 'unverified';
    new.last_verified_at := null;
  end if;

  return new;
end;
$$;

revoke all on function private.guard_affiliate_link() from public, anon, authenticated;

create trigger guard_affiliate_link
  before insert or update on public.affiliate_links
  for each row execute function private.guard_affiliate_link();

-- -----------------------------------------------------------------------------
-- The one rule for "may this link be used on this channel?"
-- -----------------------------------------------------------------------------
create or replace function private.affiliate_link_allowed(p_link_id uuid, p_channel text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.affiliate_links l
    where l.id = p_link_id
      and l.is_active
      and l.verification_status <> 'broken'
      and p_channel = any (l.allowed_channels)
  );
$$;

comment on function private.affiliate_link_allowed(uuid, text) is
  'True when the link is active, not broken and approved for the channel. Every sender must check this.';

-- Public links of a product: id and retailer only, never the URL.
create or replace function private.public_product_links(p_product_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(jsonb_build_object('id', l.id, 'retailer', l.retailer) order by l.created_at),
    '[]'::jsonb
  )
  from public.affiliate_links l
  where l.product_id = p_product_id
    and private.affiliate_link_allowed(l.id, 'public_page');
$$;

revoke all on function private.affiliate_link_allowed(uuid, text) from public, anon;
revoke all on function private.public_product_links(uuid) from public, anon, authenticated;
grant execute on function private.affiliate_link_allowed(uuid, text) to authenticated, service_role;

create or replace function public.get_published_products(
  p_category text default null,
  p_featured_only boolean default false,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  id uuid,
  product_code text,
  name text,
  slug text,
  description text,
  category text,
  image_url text,
  image_path text,
  display_price numeric,
  original_price numeric,
  currency text,
  price_last_verified_at timestamptz,
  is_featured boolean,
  links jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    p.id, p.product_code, p.name, p.slug, p.description, p.category, p.image_url,
    i.storage_path, p.display_price, p.original_price, p.currency,
    p.price_last_verified_at, p.is_featured, private.public_product_links(p.id)
  from public.products p
  left join public.product_images i on i.id = p.image_id and i.status = 'ready'
  where p.is_public
    and (p_category is null or p.category = p_category)
    and (not coalesce(p_featured_only, false) or p.is_featured)
  order by p.is_featured desc, p.created_at desc, p.id
  limit least(greatest(coalesce(p_limit, 50), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

create or replace function public.get_published_product(p_slug text)
returns table (
  id uuid,
  product_code text,
  name text,
  slug text,
  description text,
  category text,
  image_url text,
  image_path text,
  display_price numeric,
  original_price numeric,
  currency text,
  price_last_verified_at timestamptz,
  is_featured boolean,
  links jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    p.id, p.product_code, p.name, p.slug, p.description, p.category, p.image_url,
    i.storage_path, p.display_price, p.original_price, p.currency,
    p.price_last_verified_at, p.is_featured, private.public_product_links(p.id)
  from public.products p
  left join public.product_images i on i.id = p.image_id and i.status = 'ready'
  where p.is_public
    and p.slug = p_slug
  limit 1;
$$;

-- -----------------------------------------------------------------------------
-- Automations: can't be enabled with a link that isn't approved for DMs.
--   DK010  private reply, but the link isn't usable on instagram_dm
--   DK011  {{link}} in a public comment reply (comments aren't a channel)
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
  if new.public_reply_template ~* '\{\{\s*link\s*\}\}' then
    raise exception 'affiliate links cannot be posted in public comments' using errcode = 'DK011';
  end if;
  if new.private_reply_template is not null
    and not private.affiliate_link_allowed(new.affiliate_link_id, 'instagram_dm') then
    raise exception 'the affiliate link is not approved for Instagram DM' using errcode = 'DK010';
  end if;
  return new;
end;
$$;

revoke all on function private.guard_automation_channel() from public, anon, authenticated;

create trigger guard_automation_channel
  before insert or update of is_enabled, affiliate_link_id, public_reply_template, private_reply_template
  on public.automations
  for each row execute function private.guard_automation_channel();

-- -----------------------------------------------------------------------------
-- Message queue: last check before sending. Approval can be withdrawn after a
-- reply was queued, so blocked jobs are cancelled instead of handed to a worker.
-- -----------------------------------------------------------------------------
create or replace function private.queue_job_blocked(
  p_automation_id uuid,
  p_message_type text,
  p_message_text text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    exists (
      select 1 from public.automations a
      where a.id = p_automation_id
        and a.private_reply_template is not null
        and not private.affiliate_link_allowed(a.affiliate_link_id, 'instagram_dm')
    )
    -- Also covers jobs without an automation. The same URL may be stored for
    -- several products: one approved copy is enough.
    or exists (
      select 1 from public.affiliate_links l
      where position(l.affiliate_url in p_message_text) > 0
        and (
          p_message_type = 'comment_reply'
          or not exists (
            select 1 from public.affiliate_links same
            where same.affiliate_url = l.affiliate_url
              and private.affiliate_link_allowed(same.id, 'instagram_dm')
          )
        )
    );
$$;

revoke all on function private.queue_job_blocked(uuid, text, text) from public, anon, authenticated;
grant execute on function private.queue_job_blocked(uuid, text, text) to service_role;

create or replace function public.claim_message_queue_batch(
  p_limit integer default 10,
  p_lock_timeout interval default interval '5 minutes'
)
returns setof public.message_queue
language plpgsql
set search_path = ''
as $$
begin
  update public.message_queue q
  set status = 'cancelled',
      locked_at = null,
      last_error = 'Affiliate link is not approved for this channel.'
  where q.id in (
    select c.id
    from public.message_queue c
    where (
        (c.status = 'queued' and c.scheduled_at <= now())
        or (c.status = 'processing' and c.locked_at < now() - p_lock_timeout)
      )
      and private.queue_job_blocked(c.automation_id, c.message_type, c.message_text)
    for update skip locked
  );

  return query
  update public.message_queue q
  set status = 'processing',
      locked_at = now(),
      attempts = q.attempts + 1
  where q.id in (
    select c.id
    from public.message_queue c
    where c.attempts < c.max_attempts
      and (
        (c.status = 'queued' and c.scheduled_at <= now())
        or (c.status = 'processing' and c.locked_at < now() - p_lock_timeout)
      )
      and not private.queue_job_blocked(c.automation_id, c.message_type, c.message_text)
    order by c.scheduled_at
    limit least(greatest(coalesce(p_limit, 10), 1), 100)
    for update skip locked
  )
  returning q.*;
end;
$$;

comment on function public.claim_message_queue_batch(integer, interval) is
  'Worker-only: cancels due jobs whose affiliate link is not approved, then marks up to p_limit jobs as processing and returns them.';

-- -----------------------------------------------------------------------------
-- Admin search (SECURITY INVOKER: RLS limits it to admins)
-- p_sort: updated_desc (default), created_desc, product_asc, verified_asc
--         (never or longest ago first), commission_desc.
-- -----------------------------------------------------------------------------
create or replace function public.search_affiliate_links(
  p_query text default null,
  p_product_id uuid default null,
  p_retailer text default null,
  p_network text default null,
  p_is_active boolean default null,
  p_verification text default null,
  p_channel text default null,
  p_sort text default 'updated_desc',
  p_limit integer default 25,
  p_offset integer default 0
)
returns table (
  id uuid,
  product_id uuid,
  product_name text,
  product_code text,
  product_archived_at timestamptz,
  display_price numeric,
  price_last_verified_at timestamptz,
  retailer text,
  affiliate_network text,
  original_url text,
  affiliate_url text,
  commission_rate numeric,
  allowed_channels text[],
  is_active boolean,
  verification_status text,
  last_verified_at timestamptz,
  notes text,
  updated_at timestamptz,
  active_automations integer,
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
    l.id, l.product_id, p.name, p.product_code, p.archived_at, p.display_price,
    p.price_last_verified_at, l.retailer, l.affiliate_network, l.original_url, l.affiliate_url,
    l.commission_rate, l.allowed_channels, l.is_active, l.verification_status, l.last_verified_at,
    l.notes, l.updated_at,
    (select count(*)::integer from public.automations a where a.affiliate_link_id = l.id and a.is_enabled),
    count(*) over ()
  from public.affiliate_links l
  join public.products p on p.id = l.product_id
  cross join params
  where
    (params.q is null
      or p.name ilike '%' || params.pattern || '%'
      or p.product_code ilike '%' || params.pattern || '%'
      or l.affiliate_url ilike '%' || params.pattern || '%'
      or l.original_url ilike '%' || params.pattern || '%'
      or l.notes ilike '%' || params.pattern || '%')
    and (p_product_id is null or l.product_id = p_product_id)
    and (p_retailer is null or l.retailer = p_retailer)
    and (p_network is null or l.affiliate_network = p_network)
    and (p_is_active is null or l.is_active = p_is_active)
    and (p_verification is null or l.verification_status = p_verification)
    and (p_channel is null or p_channel = any (l.allowed_channels))
  order by
    case when p_sort = 'product_asc' then p.name end asc,
    case when p_sort = 'commission_desc' then l.commission_rate end desc nulls last,
    case when p_sort = 'verified_asc' then l.last_verified_at end asc nulls first,
    case when p_sort = 'created_desc' then l.created_at end desc,
    l.updated_at desc,
    l.id
  limit least(greatest(coalesce(p_limit, 25), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

revoke all on function public.search_affiliate_links(text, uuid, text, text, boolean, text, text, text, integer, integer) from public, anon;
grant execute on function public.search_affiliate_links(text, uuid, text, text, boolean, text, text, text, integer, integer) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Fix from the product_management migration: its NOT VALID check ran on every
-- update, so an older product with a price but no check date couldn't be
-- archived or given an image. Enforce the rule only when the price changes.
-- -----------------------------------------------------------------------------
alter table public.products drop constraint products_price_verified_when_priced;

create or replace function private.guard_product_price()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.display_price is null or new.price_last_verified_at is not null then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if new.display_price is not distinct from old.display_price
      and old.price_last_verified_at is null then
      return new;
    end if;
  end if;
  raise exception 'products_price_verified_when_priced: a price needs the date it was checked'
    using errcode = 'check_violation';
end;
$$;

revoke all on function private.guard_product_price() from public, anon, authenticated;

create trigger guard_product_price
  before insert or update on public.products
  for each row execute function private.guard_product_price();

-- -----------------------------------------------------------------------------
-- Duplicate: copied links start unverified with every channel off, because the
-- confirmations were given for the original. A price without a check date
-- isn't copied.
-- -----------------------------------------------------------------------------
create or replace function public.duplicate_product(p_id uuid)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_source public.products;
  v_base text;
  v_slug text;
  v_n integer := 1;
  v_new_id uuid;
begin
  select * into v_source from public.products where id = p_id;
  if not found then
    raise exception 'product not found' using errcode = 'no_data_found';
  end if;

  v_base := rtrim(left(v_source.slug, 108), '-') || '-copy';
  v_slug := v_base;
  while exists (select 1 from public.products where slug = v_slug) loop
    v_n := v_n + 1;
    v_slug := v_base || '-' || v_n;
  end loop;

  if v_source.price_last_verified_at is null then
    v_source.display_price := null;
    v_source.original_price := null;
  end if;

  insert into public.products (
    name, slug, description, category, image_url, display_price, original_price,
    currency, price_last_verified_at, is_active, is_published, is_featured
  )
  values (
    left('Copy of ' || v_source.name, 200), v_slug, v_source.description, v_source.category,
    v_source.image_url, v_source.display_price, v_source.original_price, v_source.currency,
    v_source.price_last_verified_at, false, false, false
  )
  returning id into v_new_id;

  -- Older http links can't be copied: new rows must be https.
  insert into public.affiliate_links (
    product_id, retailer, original_url, affiliate_url, affiliate_network,
    commission_rate, notes, is_active
  )
  select v_new_id, l.retailer, l.original_url, l.affiliate_url, l.affiliate_network,
    l.commission_rate, l.notes, l.is_active
  from public.affiliate_links l
  where l.product_id = p_id
    and l.original_url like 'https://%'
    and l.affiliate_url like 'https://%';

  return v_new_id;
end;
$$;
