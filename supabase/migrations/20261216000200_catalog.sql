-- =============================================================================
-- Catalog: products and affiliate links
--
-- Visibility rule: a product is public only when is_active = true, and only
-- through public.get_published_products / get_published_product (see the
-- public_api migration). Anonymous users have no direct table access.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- products
-- -----------------------------------------------------------------------------
create table public.products (
  id uuid primary key default gen_random_uuid(),
  product_code text not null,
  name text not null,
  slug text not null,
  description text,
  category text,
  image_url text,
  display_price numeric(12, 2),
  original_price numeric(12, 2),
  currency text not null default 'INR',
  price_last_verified_at timestamptz,
  is_active boolean not null default false,
  is_featured boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint products_product_code_key unique (product_code),
  constraint products_slug_key unique (slug),
  constraint products_product_code_format check (product_code ~ '^[A-Z0-9][A-Z0-9_-]{1,39}$'),
  constraint products_name_length check (char_length(btrim(name)) between 1 and 200),
  constraint products_slug_format check (
    slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 120
  ),
  constraint products_description_length check (description is null or char_length(description) <= 5000),
  constraint products_category_length check (
    category is null or char_length(btrim(category)) between 1 and 80
  ),
  constraint products_image_url_https check (image_url is null or image_url ~ '^https://'),
  constraint products_display_price_nonnegative check (display_price is null or display_price >= 0),
  constraint products_original_price_nonnegative check (original_price is null or original_price >= 0),
  constraint products_currency_iso check (currency ~ '^[A-Z]{3}$')
);

comment on table public.products is 'Affiliate products. Public only when is_active, via the get_published_* functions.';
comment on column public.products.product_code is 'Short unique code shown in posts, e.g. DK-0042. Uppercase letters, digits, - and _.';
comment on column public.products.display_price is 'Price shown to visitors. Retailer prices change: always show price_last_verified_at with it.';
comment on column public.products.original_price is 'Pre-discount price (MRP), if known.';
comment on column public.products.is_active is 'true = published and visible to the public.';

create trigger set_updated_at
  before update on public.products
  for each row execute function public.set_updated_at();

create index products_published_idx
  on public.products (is_featured desc, created_at desc)
  where is_active;
create index products_category_published_idx
  on public.products (category)
  where is_active;

-- -----------------------------------------------------------------------------
-- affiliate_links
-- -----------------------------------------------------------------------------
create table public.affiliate_links (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  retailer text not null,
  original_url text not null,
  affiliate_url text not null,
  affiliate_network text not null,
  commission_rate numeric(5, 2),
  allowed_channels text[] not null
    default array['instagram_dm', 'instagram_comment', 'link_in_bio', 'website']::text[],
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- Lets other tables reference (link, product) pairs so a link can never be
  -- attached to the wrong product.
  constraint affiliate_links_id_product_key unique (id, product_id),
  constraint affiliate_links_product_affiliate_url_key unique (product_id, affiliate_url),
  constraint affiliate_links_retailer_format check (retailer ~ '^[a-z0-9][a-z0-9_]{1,39}$'),
  constraint affiliate_links_network_format check (affiliate_network ~ '^[a-z0-9][a-z0-9_]{1,39}$'),
  constraint affiliate_links_original_url_format check (
    original_url ~ '^https?://' and char_length(original_url) <= 2048
  ),
  constraint affiliate_links_affiliate_url_format check (
    affiliate_url ~ '^https?://' and char_length(affiliate_url) <= 2048
  ),
  constraint affiliate_links_commission_rate_range check (
    commission_rate is null or (commission_rate >= 0 and commission_rate <= 100)
  ),
  constraint affiliate_links_allowed_channels_valid check (
    allowed_channels <@ array['instagram_dm', 'instagram_comment', 'link_in_bio', 'website']::text[]
  )
);

comment on table public.affiliate_links is 'Retailer affiliate URLs for a product. A product can have several (one per retailer).';
comment on column public.affiliate_links.retailer is 'Store slug, e.g. amazon, flipkart, myntra.';
comment on column public.affiliate_links.affiliate_network is 'Program slug, e.g. amazon_associates, direct.';
comment on column public.affiliate_links.commission_rate is 'Percentage (0-100), only if known.';
comment on column public.affiliate_links.allowed_channels is 'Where this link may be promoted: instagram_dm, instagram_comment, link_in_bio, website.';

create trigger set_updated_at
  before update on public.affiliate_links
  for each row execute function public.set_updated_at();

create index affiliate_links_product_id_idx on public.affiliate_links (product_id);
create index affiliate_links_active_product_idx
  on public.affiliate_links (product_id)
  where is_active;

-- -----------------------------------------------------------------------------
-- Privileges and RLS: admins only. Public access goes through functions.
-- -----------------------------------------------------------------------------
alter table public.products enable row level security;
alter table public.affiliate_links enable row level security;

revoke all on table public.products, public.affiliate_links from anon, authenticated;
grant select, insert, update, delete on table public.products, public.affiliate_links to authenticated;
grant all on table public.products, public.affiliate_links to service_role;

create policy "Admins manage products"
  on public.products for all
  to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

create policy "Admins manage affiliate links"
  on public.affiliate_links for all
  to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));
