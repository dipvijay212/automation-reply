-- =============================================================================
-- Product management
--
-- Product lifecycle (three independent flags, one derived):
--   is_active     the product is in use (promotions, automations)
--   is_published  the admin wants it listed on the public page
--   archived_at   retired; hidden everywhere by default, cannot be published
--   is_public     GENERATED: is_active AND is_published AND not archived.
--                 The only flag the public catalogue and image policy read.
--
-- Product codes (DK-0001, DK-0002, ...) are assigned by the database from a
-- sequence, so concurrent inserts can never get the same code, and they never
-- change afterwards.
--
-- Admin operations that touch several rows run as SECURITY INVOKER functions
-- (RLS still applies) so each is atomic: search, duplicate, archive, restore
-- and safe delete.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Lifecycle columns
-- -----------------------------------------------------------------------------
alter table public.products
  add column is_published boolean not null default false,
  add column archived_at timestamptz,
  add column archived_by uuid references auth.users (id) on delete set null;

-- Until now is_active meant "public". Keep every product's current visibility.
update public.products set is_published = is_active;

alter table public.products
  add column is_public boolean generated always as (
    is_active and is_published and archived_at is null
  ) stored,
  add constraint products_archived_not_published check (archived_at is null or not is_published),
  -- A shown price must say when it was checked. NOT VALID: existing rows are
  -- left alone until they are next edited.
  add constraint products_price_verified_when_priced check (
    display_price is null or price_last_verified_at is not null
  ) not valid;

comment on column public.products.is_active is 'In use (promotions, automations). Public only together with is_published.';
comment on column public.products.is_published is 'Listed on the public page while active and not archived.';
comment on column public.products.archived_at is 'Set when archived. Archived products are never public.';
comment on column public.products.is_public is 'Derived: is_active and is_published and not archived. Drives all public access.';
comment on column public.products.price_last_verified_at is
  'When the admin last checked display_price on the retailer site. Prices are entered manually, never live.';

drop index if exists public.products_published_idx;
drop index if exists public.products_category_published_idx;
create index products_public_idx on public.products (is_featured desc, created_at desc) where is_public;
create index products_category_public_idx on public.products (category) where is_public;
create index products_category_idx on public.products (category);
create index products_archived_idx on public.products (archived_at) where archived_at is not null;
create index products_updated_at_idx on public.products (updated_at desc);

-- -----------------------------------------------------------------------------
-- Product codes
-- -----------------------------------------------------------------------------
create sequence private.product_code_seq as bigint minvalue 1 start 1;

-- Continue after the highest DK-number already used.
select setval(
  'private.product_code_seq',
  coalesce(
    (select max(substring(product_code from '^DK-(\d{1,9})$')::bigint) from public.products),
    0
  ) + 1,
  false
);

create or replace function private.next_product_code()
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_number bigint;
  v_code text;
begin
  loop
    v_number := nextval('private.product_code_seq');
    -- At least 4 digits; never truncated (DK-10000 follows DK-9999).
    v_code := 'DK-' || lpad(v_number::text, greatest(4, length(v_number::text)), '0');
    -- Skip codes taken by rows that were inserted with an explicit code.
    exit when not exists (select 1 from public.products p where p.product_code = v_code);
  end loop;
  return v_code;
end;
$$;

-- API users (anyone with a JWT) always get a generated code. Trusted SQL
-- (migrations, seeds, service role) may supply one explicitly.
create or replace function private.assign_product_code()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.product_code is null or (select auth.uid()) is not null then
      new.product_code := private.next_product_code();
    end if;
  elsif new.product_code is distinct from old.product_code then
    raise exception 'product codes cannot be changed' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

revoke all on function private.next_product_code() from public, anon, authenticated;
revoke all on function private.assign_product_code() from public, anon, authenticated;

create trigger assign_product_code
  before insert or update of product_code on public.products
  for each row execute function private.assign_product_code();

-- -----------------------------------------------------------------------------
-- Public access now follows is_public
-- -----------------------------------------------------------------------------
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
    p.price_last_verified_at, p.is_featured,
    coalesce(
      (
        select jsonb_agg(jsonb_build_object('id', l.id, 'retailer', l.retailer) order by l.created_at)
        from public.affiliate_links l
        where l.product_id = p.id
          and l.is_active
          and l.allowed_channels && array['website', 'link_in_bio']::text[]
      ),
      '[]'::jsonb
    ) as links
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
    p.price_last_verified_at, p.is_featured,
    coalesce(
      (
        select jsonb_agg(jsonb_build_object('id', l.id, 'retailer', l.retailer) order by l.created_at)
        from public.affiliate_links l
        where l.product_id = p.id
          and l.is_active
          and l.allowed_channels && array['website', 'link_in_bio']::text[]
      ),
      '[]'::jsonb
    ) as links
  from public.products p
  left join public.product_images i on i.id = p.image_id and i.status = 'ready'
  where p.is_public
    and p.slug = p_slug
  limit 1;
$$;

create or replace function private.is_published_product_image(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.product_images i
    join public.products p on p.image_id = i.id and p.id = i.product_id
    where i.storage_path = p_name
      and i.status = 'ready'
      and p.is_public
  );
$$;

-- -----------------------------------------------------------------------------
-- Admin search (SECURITY INVOKER: RLS limits it to admins)
--
-- p_status: null = everything not archived; 'all'; 'public'; 'active';
--           'inactive'; 'unpublished'; 'archived'.
-- p_sort:   updated_desc (default), created_desc, created_asc, name_asc,
--           name_desc, price_asc, price_desc, code_asc, code_desc.
-- -----------------------------------------------------------------------------
create or replace function public.search_products(
  p_query text default null,
  p_category text default null,
  p_status text default null,
  p_retailer text default null,
  p_min_price numeric default null,
  p_max_price numeric default null,
  p_sort text default 'updated_desc',
  p_limit integer default 20,
  p_offset integer default 0
)
returns table (
  id uuid,
  product_code text,
  name text,
  slug text,
  category text,
  image_id uuid,
  image_path text,
  image_url text,
  display_price numeric,
  original_price numeric,
  currency text,
  price_last_verified_at timestamptz,
  is_active boolean,
  is_published boolean,
  is_public boolean,
  is_featured boolean,
  archived_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz,
  retailers text[],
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
    p.id, p.product_code, p.name, p.slug, p.category, p.image_id, i.storage_path, p.image_url,
    p.display_price, p.original_price, p.currency, p.price_last_verified_at,
    p.is_active, p.is_published, p.is_public, p.is_featured, p.archived_at,
    p.created_at, p.updated_at,
    coalesce(
      (select array_agg(distinct l.retailer order by l.retailer)
       from public.affiliate_links l where l.product_id = p.id),
      '{}'::text[]
    ),
    (select count(*)::integer from public.automations a where a.product_id = p.id and a.is_enabled),
    count(*) over ()
  from public.products p
  cross join params
  left join public.product_images i on i.id = p.image_id and i.status = 'ready'
  where
    (params.q is null
      or p.name ilike '%' || params.pattern || '%'
      or p.product_code ilike '%' || params.pattern || '%'
      or p.slug ilike '%' || params.pattern || '%')
    and (p_category is null or p.category = p_category)
    and (p_retailer is null
      or exists (select 1 from public.affiliate_links l where l.product_id = p.id and l.retailer = p_retailer))
    and (p_min_price is null or p.display_price >= p_min_price)
    and (p_max_price is null or p.display_price <= p_max_price)
    and case coalesce(p_status, '')
      when 'all' then true
      when 'archived' then p.archived_at is not null
      when 'public' then p.is_public
      when 'active' then p.is_active and p.archived_at is null
      when 'inactive' then not p.is_active and p.archived_at is null
      when 'unpublished' then not p.is_published and p.archived_at is null
      else p.archived_at is null
    end
  order by
    case when p_sort = 'name_asc' then p.name end asc,
    case when p_sort = 'name_desc' then p.name end desc,
    case when p_sort = 'price_asc' then p.display_price end asc nulls last,
    case when p_sort = 'price_desc' then p.display_price end desc nulls last,
    case when p_sort = 'code_asc' then p.product_code end asc,
    case when p_sort = 'code_desc' then p.product_code end desc,
    case when p_sort = 'created_asc' then p.created_at end asc,
    case when p_sort = 'created_desc' then p.created_at end desc,
    p.updated_at desc,
    p.id
  limit least(greatest(coalesce(p_limit, 20), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

comment on function public.search_products(text, text, text, text, numeric, numeric, text, integer, integer) is
  'Admin product list with filters, sorting, pagination and total_count. RLS: admins only.';

create or replace function public.list_product_categories()
returns setof text
language sql
stable
security invoker
set search_path = ''
as $$
  select distinct p.category from public.products p where p.category is not null order by 1;
$$;

-- -----------------------------------------------------------------------------
-- Duplicate: a new, inactive, unpublished copy with a fresh code and unique
-- slug, plus copies of its affiliate links. The image is not copied (files
-- belong to one product); upload one for the copy.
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

  insert into public.affiliate_links (
    product_id, retailer, original_url, affiliate_url, affiliate_network,
    commission_rate, allowed_channels, is_active
  )
  select v_new_id, l.retailer, l.original_url, l.affiliate_url, l.affiliate_network,
    l.commission_rate, l.allowed_channels, l.is_active
  from public.affiliate_links l
  where l.product_id = p_id;

  return v_new_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Archive / restore
-- -----------------------------------------------------------------------------
create or replace function public.archive_product(p_id uuid, p_pause_automations boolean default false)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_paused integer := 0;
begin
  update public.products
    set archived_at = now(), archived_by = (select auth.uid()), is_published = false, is_active = false
    where id = p_id and archived_at is null;

  if not found and not exists (select 1 from public.products where id = p_id) then
    raise exception 'product not found' using errcode = 'no_data_found';
  end if;

  if p_pause_automations then
    update public.automations set is_enabled = false where product_id = p_id and is_enabled;
    get diagnostics v_paused = row_count;
  end if;

  return v_paused;
end;
$$;

-- Restored products come back inactive and unpublished: going public again is
-- a deliberate step.
create or replace function public.restore_product(p_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.products set archived_at = null, archived_by = null
    where id = p_id and archived_at is not null;
  if not found and not exists (select 1 from public.products where id = p_id) then
    raise exception 'product not found' using errcode = 'no_data_found';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Safe delete. Refuses (custom SQLSTATEs the app maps to messages):
--   DK001  the product is not archived
--   DK002  an automation uses it (automations.product_id is ON DELETE RESTRICT)
--   DK003  it has click history (deleting would erase analytics via cascade)
-- Returns the storage paths of its images so the caller can delete the files.
-- -----------------------------------------------------------------------------
create or replace function public.delete_product(p_id uuid)
returns text[]
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_archived timestamptz;
  v_paths text[];
begin
  select archived_at into v_archived from public.products where id = p_id for update;
  if not found then
    raise exception 'product not found' using errcode = 'no_data_found';
  end if;
  if v_archived is null then
    raise exception 'archive the product before deleting it' using errcode = 'DK001';
  end if;
  if exists (select 1 from public.automations a where a.product_id = p_id) then
    raise exception 'automations use this product' using errcode = 'DK002';
  end if;
  if exists (select 1 from public.click_analytics c where c.product_id = p_id) then
    raise exception 'this product has click history' using errcode = 'DK003';
  end if;

  select coalesce(array_agg(i.storage_path), '{}') into v_paths
    from public.product_images i where i.product_id = p_id;

  delete from public.products where id = p_id;
  return v_paths;
end;
$$;

-- -----------------------------------------------------------------------------
-- Privileges: admin functions are for signed-in users (RLS decides the rest).
-- -----------------------------------------------------------------------------
revoke all on function public.search_products(text, text, text, text, numeric, numeric, text, integer, integer) from public, anon;
revoke all on function public.list_product_categories() from public, anon;
revoke all on function public.duplicate_product(uuid) from public, anon;
revoke all on function public.archive_product(uuid, boolean) from public, anon;
revoke all on function public.restore_product(uuid) from public, anon;
revoke all on function public.delete_product(uuid) from public, anon;

grant execute on function public.search_products(text, text, text, text, numeric, numeric, text, integer, integer) to authenticated, service_role;
grant execute on function public.list_product_categories() to authenticated, service_role;
grant execute on function public.duplicate_product(uuid) to authenticated, service_role;
grant execute on function public.archive_product(uuid, boolean) to authenticated, service_role;
grant execute on function public.restore_product(uuid) to authenticated, service_role;
grant execute on function public.delete_product(uuid) to authenticated, service_role;
