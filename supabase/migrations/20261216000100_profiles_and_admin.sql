-- =============================================================================
-- Profiles and admin authorization
--
-- * `private` schema: helpers and secrets that are NOT exposed through the
--   Supabase Data API (only `public` is exposed).
-- * `public.profiles`: one row per auth user. `role = 'admin'` is the single
--   source of truth for database-level admin access (used by every RLS policy).
-- * New users get role 'viewer'. Promote the admin manually (see README):
--     update public.profiles set role = 'admin' where email = 'you@example.com';
-- =============================================================================

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- profiles
-- -----------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  full_name text,
  avatar_url text,
  role text not null default 'viewer',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint profiles_email_lowercase check (email is null or email = lower(email)),
  constraint profiles_full_name_length check (full_name is null or char_length(full_name) <= 120),
  constraint profiles_avatar_url_https check (avatar_url is null or avatar_url ~ '^https://'),
  constraint profiles_role_valid check (role in ('admin', 'viewer'))
);

comment on table public.profiles is 'One row per Supabase Auth user. role = admin grants access to private data via RLS.';
comment on column public.profiles.role is 'admin | viewer. Change only from the SQL editor or with the service role.';

create unique index profiles_email_key on public.profiles (email) where email is not null;
create index profiles_admin_idx on public.profiles (id) where role = 'admin';

create trigger set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- private.is_admin(): used by RLS policies.
-- SECURITY DEFINER so it can read profiles without recursive RLS checks.
-- -----------------------------------------------------------------------------
create or replace function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = (select auth.uid())
      and p.role = 'admin'
  );
$$;

comment on function private.is_admin() is 'True when the current JWT belongs to a profile with role = admin.';

revoke all on function private.is_admin() from public, anon;
grant execute on function private.is_admin() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Keep profiles in sync with auth.users
-- -----------------------------------------------------------------------------
create or replace function private.handle_auth_user_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email)
  values (new.id, lower(new.email))
  on conflict (id) do nothing;
  return new;
end;
$$;

create or replace function private.handle_auth_user_email_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles set email = lower(new.email) where id = new.id;
  return new;
end;
$$;

revoke all on function private.handle_auth_user_created() from public, anon, authenticated;
revoke all on function private.handle_auth_user_email_changed() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_auth_user_created();

create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row
  when (old.email is distinct from new.email)
  execute function private.handle_auth_user_email_changed();

-- Backfill users created before this migration (non-destructive).
insert into public.profiles (id, email)
select u.id, lower(u.email)
from auth.users u
on conflict (id) do nothing;

-- -----------------------------------------------------------------------------
-- Privileges and RLS
-- Users can read their own profile and edit only name/avatar. Nobody can change
-- `role` through the API: there is no column grant for it.
-- -----------------------------------------------------------------------------
alter table public.profiles enable row level security;

revoke all on table public.profiles from anon, authenticated;
grant select on table public.profiles to authenticated;
grant update (full_name, avatar_url) on table public.profiles to authenticated;
grant all on table public.profiles to service_role;

create policy "Users read own profile; admins read all"
  on public.profiles for select
  to authenticated
  using (id = (select auth.uid()) or (select private.is_admin()));

create policy "Users update own profile"
  on public.profiles for update
  to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));
