-- =============================================================================
-- Public product page (/shop)
--
-- * One switch, `public_page.enabled`, off by default. While it is off the
--   database returns no products, links or product images to visitors, whatever
--   the app does.
-- * It can't be switched on until a published product has a link whose program
--   is confirmed to permit the public page, and a contact address is set.
-- * Visitors now get the affiliate URL itself, exactly as the admin pasted it.
--   The page links straight to the retailer: no redirect, no click tracking.
-- * Products are looked up by product code, the code shown in posts.
-- * The legacy products.image_url is no longer public: nobody confirmed the
--   rights to those images. Uploaded images need that confirmation.
-- =============================================================================

insert into public.settings (key, value, description) values
  ('public_page.enabled', 'false'::jsonb, 'Shows the public product page (/shop).'),
  ('public_page.contact_email', '""'::jsonb, 'Contact address on the public pages and in the privacy policy.')
on conflict (key) do nothing;

create function private.public_page_enabled()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.settings where key = 'public_page.enabled' and value = 'true'::jsonb
  );
$$;
revoke all on function private.public_page_enabled() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Guard
--   DK040  no published product has a link approved for the public page
--   DK041  no contact address
-- Switching off is always possible.
-- -----------------------------------------------------------------------------
create function private.guard_public_page_settings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.key = 'public_page.contact_email' then
    if jsonb_typeof(new.value) <> 'string' or char_length(new.value #>> '{}') > 254 then
      raise exception 'the contact address must be text' using errcode = 'check_violation';
    end if;
    if new.value = '""'::jsonb and private.public_page_enabled() then
      raise exception 'the public page needs a contact address' using errcode = 'DK041';
    end if;
  end if;

  if new.key = 'public_page.enabled' and new.value is distinct from 'false'::jsonb then
    if new.value <> 'true'::jsonb then
      raise exception 'public_page.enabled must be true or false' using errcode = 'check_violation';
    end if;
    if not exists (
      select 1 from public.affiliate_links l
      join public.products p on p.id = l.product_id
      where p.is_public and private.affiliate_link_allowed(l.id, 'public_page')
    ) then
      raise exception 'no published product has a link approved for the public page'
        using errcode = 'DK040';
    end if;
    if not exists (
      select 1 from public.settings where key = 'public_page.contact_email' and value <> '""'::jsonb
    ) then
      raise exception 'the public page needs a contact address' using errcode = 'DK041';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_public_page_settings() from public, anon, authenticated;

create trigger guard_public_page_settings
  before insert or update on public.settings
  for each row execute function private.guard_public_page_settings();

-- -----------------------------------------------------------------------------
-- Public read API
-- -----------------------------------------------------------------------------
drop function public.get_published_products(text, boolean, integer, integer);
drop function public.get_published_product(text);

-- One link per retailer, so there is one button each: verified links first,
-- then the newest. `network` decides which disclosure the page must show.
create or replace function private.public_product_links(p_product_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object('retailer', b.retailer, 'network', b.affiliate_network, 'url', b.affiliate_url)
      order by b.retailer
    ),
    '[]'::jsonb
  )
  from (
    select distinct on (l.retailer) l.retailer, l.affiliate_network, l.affiliate_url
    from public.affiliate_links l
    where l.product_id = p_product_id
      and private.affiliate_link_allowed(l.id, 'public_page')
    order by l.retailer, (l.verification_status = 'verified') desc, l.created_at desc, l.id
  ) b;
$$;

create function public.get_public_page()
returns table (enabled boolean, contact_email text)
language sql
stable
security definer
set search_path = ''
as $$
  select
    private.public_page_enabled(),
    (select nullif(value #>> '{}', '') from public.settings where key = 'public_page.contact_email');
$$;
comment on function public.get_public_page() is
  'Whether the public product page is on, and the contact address (shown on the legal pages too).';

create function public.get_published_products(
  p_query text default null,
  p_category text default null,
  p_retailer text default null,
  p_featured_only boolean default false,
  p_limit integer default 24,
  p_offset integer default 0
)
returns table (
  product_code text,
  name text,
  description text,
  category text,
  image_path text,
  display_price numeric,
  original_price numeric,
  currency text,
  price_last_verified_at timestamptz,
  is_featured boolean,
  updated_at timestamptz,
  links jsonb,
  total_count bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  with params as (
    select
      nullif(btrim(p_query), '') as q,
      replace(replace(replace(btrim(coalesce(p_query, '')), '\', '\\'), '%', '\%'), '_', '\_') as pattern,
      -- "dk 0001" and "dk0001" both find DK-0001.
      nullif(regexp_replace(upper(coalesce(p_query, '')), '[^A-Z0-9]', '', 'g'), '') as code
  )
  select
    p.product_code, p.name, p.description, p.category, i.storage_path, p.display_price,
    p.original_price, p.currency, p.price_last_verified_at, p.is_featured, p.updated_at,
    private.public_product_links(p.id), count(*) over ()
  from public.products p
  cross join params
  left join public.product_images i on i.id = p.image_id and i.status = 'ready'
  where private.public_page_enabled()
    and p.is_public
    and (params.q is null
      or p.name ilike '%' || params.pattern || '%'
      or regexp_replace(p.product_code, '[^A-Z0-9]', '', 'g') like '%' || params.code || '%')
    and (p_category is null or p.category = p_category)
    and (p_retailer is null or exists (
      select 1 from public.affiliate_links l
      where l.product_id = p.id and l.retailer = p_retailer
        and private.affiliate_link_allowed(l.id, 'public_page')
    ))
    and (not coalesce(p_featured_only, false) or p.is_featured)
  order by p.created_at desc, p.id
  limit least(greatest(coalesce(p_limit, 24), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
$$;
comment on function public.get_published_products(text, text, text, boolean, integer, integer) is
  'Public page, newest first: active and published products, whitelisted columns, links approved for the public page. Empty while the page is off.';

create function public.get_published_product(p_code text)
returns table (
  product_code text,
  name text,
  description text,
  category text,
  image_path text,
  display_price numeric,
  original_price numeric,
  currency text,
  price_last_verified_at timestamptz,
  is_featured boolean,
  updated_at timestamptz,
  links jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    p.product_code, p.name, p.description, p.category, i.storage_path, p.display_price,
    p.original_price, p.currency, p.price_last_verified_at, p.is_featured, p.updated_at,
    private.public_product_links(p.id)
  from public.products p
  left join public.product_images i on i.id = p.image_id and i.status = 'ready'
  where private.public_page_enabled()
    and p.is_public
    and p.product_code = upper(p_code);
$$;

create function public.get_published_filters()
returns table (categories text[], retailers text[])
language sql
stable
security definer
set search_path = ''
as $$
  with visible as (
    select p.id, p.category from public.products p
    where private.public_page_enabled() and p.is_public
  )
  select
    coalesce((select array_agg(distinct v.category order by v.category) from visible v
      where v.category is not null), '{}'),
    coalesce((select array_agg(distinct l.retailer order by l.retailer)
      from public.affiliate_links l join visible v on v.id = l.product_id
      where private.affiliate_link_allowed(l.id, 'public_page')), '{}');
$$;
comment on function public.get_published_filters() is
  'Categories and retailers that have something to show on the public page.';

revoke all on function public.get_public_page() from public;
revoke all on function public.get_published_products(text, text, text, boolean, integer, integer) from public;
revoke all on function public.get_published_product(text) from public;
revoke all on function public.get_published_filters() from public;
grant execute on function public.get_public_page() to anon, authenticated, service_role;
grant execute on function public.get_published_products(text, text, text, boolean, integer, integer) to anon, authenticated, service_role;
grant execute on function public.get_published_product(text) to anon, authenticated, service_role;
grant execute on function public.get_published_filters() to anon, authenticated, service_role;

-- Product images disappear together with the page.
create or replace function private.is_published_product_image(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.public_page_enabled() and exists (
    select 1
    from public.product_images i
    join public.products p on p.image_id = i.id and p.id = i.product_id
    where i.storage_path = p_name
      and i.status = 'ready'
      and p.is_public
  );
$$;
comment on function private.is_published_product_image(text) is
  'True when the public page is on and the object is the ready, current image of a public product. Used by the public read policy.';

-- -----------------------------------------------------------------------------
-- Admin: what would visitors see? (SECURITY INVOKER: RLS limits it to admins)
-- -----------------------------------------------------------------------------
create function public.public_page_overview()
returns table (published_products integer, products_without_link integer, programs jsonb)
language sql
stable
security invoker
set search_path = ''
as $$
  with approved as (
    select l.product_id, l.retailer, l.affiliate_network
    from public.affiliate_links l
    join public.products p on p.id = l.product_id
    where p.is_public and private.affiliate_link_allowed(l.id, 'public_page')
  )
  select
    (select count(*)::integer from public.products p where p.is_public),
    (select count(*)::integer from public.products p
      where p.is_public and not exists (select 1 from approved a where a.product_id = p.id)),
    coalesce((
      select jsonb_agg(
        jsonb_build_object('network', g.affiliate_network, 'retailer', g.retailer, 'links', g.n)
        order by g.affiliate_network, g.retailer
      )
      from (
        select a.affiliate_network, a.retailer, count(*)::integer as n
        from approved a group by 1, 2
      ) g
    ), '[]'::jsonb);
$$;
revoke all on function public.public_page_overview() from public, anon;
grant execute on function public.public_page_overview() to authenticated, service_role;
