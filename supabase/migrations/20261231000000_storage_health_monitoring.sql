-- =============================================================================
-- Supabase Storage monitoring for /admin/system-health
--
-- Tracks verified product-image bytes and bucket object count against the
-- configurable platform.storage_mb quota (1000 MB = 1 GB Supabase Free tier).
-- =============================================================================

insert into public.settings (key, value, description) values
  ('platform.storage_mb', '1000'::jsonb, 'Monthly/plan Supabase Storage quota in MB before System Health warns.')
on conflict (key) do nothing;

create function public.get_storage_health()
returns table (
  bucket_files bigint,
  tracked_bytes bigint,
  ready_images bigint,
  pending_images bigint,
  storage_limit_mb integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit_mb integer := private.setting_int('platform.storage_mb', 1000, 1, 1048576);
begin
  if not private.is_admin() then
    raise exception 'permission denied: admin only' using errcode = '42501';
  end if;

  return query select
    (select count(*) from storage.objects where bucket_id = 'product-images'),
    coalesce((select sum(size_bytes)::bigint from public.product_images where status = 'ready'), 0),
    (select count(*) from public.product_images where status = 'ready'),
    (select count(*) from public.product_images where status = 'pending'),
    v_limit_mb;
end;
$$;

revoke all on function public.get_storage_health() from public, anon;
grant execute on function public.get_storage_health() to authenticated, service_role;
