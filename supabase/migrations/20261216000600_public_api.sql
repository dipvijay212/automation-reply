-- =============================================================================
-- Public read API
--
-- The ONLY way anonymous visitors read data. SECURITY DEFINER functions return
-- an explicit whitelist of columns for active (published) products and their
-- active links' id + retailer. Affiliate URLs, commission rates, original URLs
-- and every other table stay private. Clicks resolve the destination
-- server-side (redirect route) so they can be counted.
-- =============================================================================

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
    p.id,
    p.product_code,
    p.name,
    p.slug,
    p.description,
    p.category,
    p.image_url,
    p.display_price,
    p.original_price,
    p.currency,
    p.price_last_verified_at,
    p.is_featured,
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
  where p.is_active
    and (p_category is null or p.category = p_category)
    and (not coalesce(p_featured_only, false) or p.is_featured)
  order by p.is_featured desc, p.created_at desc, p.id
  limit least(greatest(coalesce(p_limit, 50), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

comment on function public.get_published_products(text, boolean, integer, integer) is
  'Public catalogue: active products only, whitelisted columns, links as [{id, retailer}].';

create or replace function public.get_published_product(p_slug text)
returns table (
  id uuid,
  product_code text,
  name text,
  slug text,
  description text,
  category text,
  image_url text,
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
    p.id,
    p.product_code,
    p.name,
    p.slug,
    p.description,
    p.category,
    p.image_url,
    p.display_price,
    p.original_price,
    p.currency,
    p.price_last_verified_at,
    p.is_featured,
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
  where p.is_active
    and p.slug = p_slug
  limit 1;
$$;

comment on function public.get_published_product(text) is
  'Public product detail by slug: active products only, whitelisted columns.';

revoke all on function public.get_published_products(text, boolean, integer, integer) from public;
revoke all on function public.get_published_product(text) from public;
grant execute on function public.get_published_products(text, boolean, integer, integer)
  to anon, authenticated, service_role;
grant execute on function public.get_published_product(text) to anon, authenticated, service_role;
