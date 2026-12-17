-- =============================================================================
-- Product image management
--
-- Replaces the public-bucket model from the storage migration:
--
-- * The `product-images` bucket becomes PRIVATE. Nothing in it is readable by
--   URL. Visitors get an image only when it is the `ready` image of an ACTIVE
--   product (storage policy below); the app serves those through
--   /media/product-images/<path>, which downloads with the anon role, so the
--   database decides what is public.
-- * Every stored file has a row in `public.product_images`. The object path is
--   derived from that row (products/<product_id>/<image_id>.<ext>) and is
--   unique, so uploads never collide and an object can't be uploaded unless
--   its row was created first.
-- * `products.image_id` points at the product's current image. An image that a
--   product points at can't be deleted: not the row (foreign key) and not the
--   file (storage delete policy).
-- * Files are immutable: no update/upsert. "Replace" uploads a new file and
--   deletes the old one, which also makes long-lived caching safe.
-- * Rows start `pending`. Only the server (service role) marks them `ready`,
--   after it has checked the file's real type, size and dimensions.
-- * `find_orphaned_product_images()` lists leftovers from failed or abandoned
--   uploads so a scheduled job can remove them.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Bucket: private, JPEG/PNG/WebP only, 5 MB hard cap (the app's configurable
-- limit must stay at or below this).
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-images', 'product-images', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Admins list product images" on storage.objects;
drop policy if exists "Admins upload product images" on storage.objects;
drop policy if exists "Admins update product images" on storage.objects;
drop policy if exists "Admins delete product images" on storage.objects;

-- -----------------------------------------------------------------------------
-- product_images
-- -----------------------------------------------------------------------------
create table public.product_images (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  mime_type text not null,
  storage_path text not null generated always as (
    'products/' || product_id::text || '/' || id::text || '.' ||
    case mime_type when 'image/jpeg' then 'jpg' when 'image/png' then 'png' else 'webp' end
  ) stored,
  status text not null default 'pending',
  size_bytes integer,
  width integer,
  height integer,
  uploaded_by uuid default auth.uid() references auth.users (id) on delete set null,
  rights_confirmed boolean not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint product_images_id_product_key unique (id, product_id),
  constraint product_images_storage_path_key unique (storage_path),
  constraint product_images_mime_type_valid check (mime_type in ('image/jpeg', 'image/png', 'image/webp')),
  constraint product_images_status_valid check (status in ('pending', 'ready')),
  constraint product_images_rights_confirmed check (rights_confirmed),
  constraint product_images_size_positive check (size_bytes is null or size_bytes > 0),
  constraint product_images_dimensions_valid check (
    (width is null or width between 1 and 20000) and (height is null or height between 1 and 20000)
  ),
  constraint product_images_ready_has_metadata check (
    status = 'pending' or (size_bytes is not null and width is not null and height is not null)
  )
);

comment on table public.product_images is
  'Files in the product-images bucket. One row per object; object path = storage_path.';
comment on column public.product_images.storage_path is
  'Object name in the product-images bucket. Derived from product_id, id and mime_type.';
comment on column public.product_images.status is
  'pending = upload URL issued, file not verified. ready = server verified type, size and dimensions.';
comment on column public.product_images.rights_confirmed is
  'The uploader confirmed they own the image or are authorised to use it. Must be true.';

create trigger set_updated_at
  before update on public.product_images
  for each row execute function public.set_updated_at();

create trigger audit_row_change after insert or update or delete on public.product_images
  for each row execute function private.audit_row_change();

create index product_images_product_id_idx on public.product_images (product_id);
create index product_images_pending_idx on public.product_images (created_at) where status = 'pending';

-- Identity, path and type never change; status only moves pending -> ready.
create or replace function private.guard_product_image_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
    or new.product_id is distinct from old.product_id
    or new.mime_type is distinct from old.mime_type
    or new.uploaded_by is distinct from old.uploaded_by
    or new.created_at is distinct from old.created_at then
    raise exception 'product image identity, type and owner are immutable'
      using errcode = 'check_violation';
  end if;
  if old.status = 'ready' and new.status <> 'ready' then
    raise exception 'a ready product image cannot return to pending'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

revoke all on function private.guard_product_image_update() from public, anon, authenticated;

create trigger guard_product_image_update
  before update on public.product_images
  for each row execute function private.guard_product_image_update();

-- -----------------------------------------------------------------------------
-- products.image_id: the product's current image. The composite key makes it
-- impossible to point a product at another product's image, and NO ACTION
-- blocks deleting an image row that a product still uses.
-- -----------------------------------------------------------------------------
alter table public.products add column image_id uuid;
alter table public.products
  add constraint products_image_fkey
  foreign key (image_id, id) references public.product_images (id, product_id);

comment on column public.products.image_id is
  'Current image (product_images.id, must be ready). image_url remains as an external fallback.';

create index products_image_id_idx on public.products (image_id) where image_id is not null;

create or replace function private.guard_product_image_reference()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.image_id is not null and not exists (
    select 1 from public.product_images i where i.id = new.image_id and i.status = 'ready'
  ) then
    raise exception 'product image % is not verified yet', new.image_id
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

revoke all on function private.guard_product_image_reference() from public, anon, authenticated;

create trigger guard_product_image_reference
  before insert or update of image_id on public.products
  for each row execute function private.guard_product_image_reference();

-- -----------------------------------------------------------------------------
-- Privileges and RLS on product_images
--
-- Admins may create pending rows (choosing only product, type and the rights
-- confirmation), read and delete them. Only service_role can mark a row ready,
-- which the server does after verifying the uploaded bytes.
-- -----------------------------------------------------------------------------
alter table public.product_images enable row level security;

revoke all on table public.product_images from anon, authenticated;
grant select, delete on table public.product_images to authenticated;
grant insert (product_id, mime_type, rights_confirmed) on table public.product_images to authenticated;
grant all on table public.product_images to service_role;

create policy "Admins read product images"
  on public.product_images for select to authenticated
  using ((select private.is_admin()));

create policy "Admins create pending product images"
  on public.product_images for insert to authenticated
  with check ((select private.is_admin()) and status = 'pending');

create policy "Admins delete product images"
  on public.product_images for delete to authenticated
  using ((select private.is_admin()));

-- -----------------------------------------------------------------------------
-- Storage policy helpers (SECURITY DEFINER: they read tables the caller,
-- possibly anon, has no privileges on, and return only a boolean).
-- -----------------------------------------------------------------------------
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
      and p.is_active
  );
$$;

create or replace function private.is_pending_product_image(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.product_images i where i.storage_path = p_name and i.status = 'pending'
  );
$$;

create or replace function private.is_product_image_in_use(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.product_images i
    join public.products p on p.image_id = i.id
    where i.storage_path = p_name
  );
$$;

comment on function private.is_published_product_image(text) is
  'True when the object is the ready, current image of an active product. Used by the public read policy.';
comment on function private.is_pending_product_image(text) is
  'True when a pending product_images row reserves this object name. Used by the upload policy.';
comment on function private.is_product_image_in_use(text) is
  'True when any product (active or draft) currently uses this object. Used by the delete policy.';

revoke all on function private.is_published_product_image(text) from public;
revoke all on function private.is_pending_product_image(text) from public, anon;
revoke all on function private.is_product_image_in_use(text) from public, anon;
grant execute on function private.is_published_product_image(text) to anon, authenticated, service_role;
grant execute on function private.is_pending_product_image(text) to authenticated, service_role;
grant execute on function private.is_product_image_in_use(text) to authenticated, service_role;

-- anon needs schema usage to evaluate the public read policy. It still has no
-- privilege on any other function or table in `private`.
grant usage on schema private to anon;

-- -----------------------------------------------------------------------------
-- Storage policies on storage.objects (bucket product-images)
--
--   SELECT  anon + authenticated: only images of published products
--           admins: everything (previews of drafts, verification)
--   INSERT  admins, only to a name reserved by a pending product_images row
--   UPDATE  nobody (no upsert, overwrite or move: files are immutable)
--   DELETE  admins, only when no product uses the file
--
-- Signed upload URLs are authorised against the INSERT policy when the URL is
-- created, with the admin's JWT.
-- -----------------------------------------------------------------------------
create policy "Public reads images of published products"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'product-images' and (select private.is_published_product_image(name)));

create policy "Admins read product images"
  on storage.objects for select to authenticated
  using (bucket_id = 'product-images' and (select private.is_admin()));

create policy "Admins upload reserved product images"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'product-images'
    and (select private.is_admin())
    and (select private.is_pending_product_image(name))
  );

create policy "Admins delete unused product images"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'product-images'
    and (select private.is_admin())
    and not (select private.is_product_image_in_use(name))
  );

-- -----------------------------------------------------------------------------
-- Orphan detection for the cleanup job (service_role only).
--
--   pending_expired  row still pending after the grace period: the upload
--                    failed or was abandoned (signed URLs expire after 2 h)
--   unattached       ready row that no product uses after the grace period
--   missing_row      object with no product_images row (e.g. a crash between
--                    deleting the row and deleting the file)
-- -----------------------------------------------------------------------------
create or replace function public.find_orphaned_product_images(
  p_grace interval default interval '24 hours',
  p_limit integer default 500
)
returns table (storage_path text, image_id uuid, reason text)
language sql
stable
security definer
set search_path = ''
as $$
  (
    select i.storage_path, i.id, case i.status when 'pending' then 'pending_expired' else 'unattached' end
    from public.product_images i
    where i.created_at < now() - p_grace
      and not exists (select 1 from public.products p where p.image_id = i.id)
    order by i.created_at
    limit least(greatest(coalesce(p_limit, 500), 1), 1000)
  )
  union all
  (
    select o.name, null::uuid, 'missing_row'
    from storage.objects o
    where o.bucket_id = 'product-images'
      and o.created_at < now() - p_grace
      and not exists (select 1 from public.product_images i where i.storage_path = o.name)
    order by o.created_at
    limit least(greatest(coalesce(p_limit, 500), 1), 1000)
  );
$$;

comment on function public.find_orphaned_product_images(interval, integer) is
  'Lists product image files/rows left behind by failed or abandoned uploads. service_role only.';

revoke all on function public.find_orphaned_product_images(interval, integer) from public, anon, authenticated;
grant execute on function public.find_orphaned_product_images(interval, integer) to service_role;

-- -----------------------------------------------------------------------------
-- Public read API: add image_path (the storage path of the product's ready
-- image, or null). The return type changes, so the functions are recreated.
-- -----------------------------------------------------------------------------
drop function public.get_published_products(text, boolean, integer, integer);
drop function public.get_published_product(text);

create function public.get_published_products(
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
    p.id,
    p.product_code,
    p.name,
    p.slug,
    p.description,
    p.category,
    p.image_url,
    i.storage_path,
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
  left join public.product_images i on i.id = p.image_id and i.status = 'ready'
  where p.is_active
    and (p_category is null or p.category = p_category)
    and (not coalesce(p_featured_only, false) or p.is_featured)
  order by p.is_featured desc, p.created_at desc, p.id
  limit least(greatest(coalesce(p_limit, 50), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

comment on function public.get_published_products(text, boolean, integer, integer) is
  'Public catalogue: active products only, whitelisted columns, links as [{id, retailer}].';

create function public.get_published_product(p_slug text)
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
    p.id,
    p.product_code,
    p.name,
    p.slug,
    p.description,
    p.category,
    p.image_url,
    i.storage_path,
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
  left join public.product_images i on i.id = p.image_id and i.status = 'ready'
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
