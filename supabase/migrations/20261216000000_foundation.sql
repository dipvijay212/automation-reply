-- DealKhoj foundation migration.
-- Shared helpers only. Business tables (links, products, automations, ...)
-- are added by their own migrations in later phases.

-- Keeps an `updated_at timestamptz` column current. Attach per table:
--   create trigger set_updated_at before update on public.<table>
--     for each row execute function public.set_updated_at();
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

comment on function public.set_updated_at() is
  'Trigger function that sets NEW.updated_at to now() on UPDATE.';
