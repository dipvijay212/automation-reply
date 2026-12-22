-- =============================================================================
-- Cloudinary product image storage support
--
-- Product images are now stored in Cloudinary (delivery type `authenticated`)
-- while metadata remains in `public.product_images` with the same unique
-- `storage_path` (`products/<product_id>/<image_id>.<ext>`).
--
-- Exposes `public.is_published_product_image(text)` so `/media/product-images`
-- can check publication state as the `anon` role before fetching the asset from
-- Cloudinary.
-- =============================================================================

create or replace function public.is_published_product_image(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_published_product_image(p_name);
$$;

comment on function public.is_published_product_image(text) is
  'True when the public page is on and storage_path belongs to the ready, current image of a public product. Used by /media/product-images.';

revoke all on function public.is_published_product_image(text) from public;
grant execute on function public.is_published_product_image(text)
  to anon, authenticated, service_role;
