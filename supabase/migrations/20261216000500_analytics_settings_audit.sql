-- =============================================================================
-- Click analytics, settings and audit logs
-- =============================================================================

-- -----------------------------------------------------------------------------
-- click_analytics: one row per outbound affiliate click.
-- Privacy: no raw IP addresses or user agents. visitor_hash is a salted,
-- rotating SHA-256 computed server-side, used only for unique-visitor counts.
-- -----------------------------------------------------------------------------
create table public.click_analytics (
  id bigint generated always as identity primary key,
  affiliate_link_id uuid not null,
  product_id uuid not null,
  clicked_at timestamptz not null default now(),
  source text not null default 'other',
  referrer_host text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  device_type text not null default 'unknown',
  country_code text,
  visitor_hash text,
  is_bot boolean not null default false,

  constraint click_analytics_link_product_fkey
    foreign key (affiliate_link_id, product_id)
    references public.affiliate_links (id, product_id)
    on update cascade
    on delete cascade,
  constraint click_analytics_source_valid check (
    source in ('link_in_bio', 'shop', 'instagram_dm', 'instagram_comment', 'website', 'other')
  ),
  constraint click_analytics_device_type_valid check (
    device_type in ('mobile', 'tablet', 'desktop', 'bot', 'unknown')
  ),
  constraint click_analytics_referrer_host_length check (
    referrer_host is null or char_length(referrer_host) <= 255
  ),
  constraint click_analytics_utm_length check (
    coalesce(char_length(utm_source), 0) <= 100
    and coalesce(char_length(utm_medium), 0) <= 100
    and coalesce(char_length(utm_campaign), 0) <= 100
  ),
  constraint click_analytics_country_code_format check (country_code is null or country_code ~ '^[A-Z]{2}$'),
  constraint click_analytics_visitor_hash_format check (visitor_hash is null or visitor_hash ~ '^[0-9a-f]{64}$')
);

comment on table public.click_analytics is 'Affiliate link clicks. Inserted server-side (service role). No raw IPs or user agents.';
comment on column public.click_analytics.visitor_hash is 'SHA-256 of a rotating salt + coarse visitor signal. Never store raw IPs.';

create index click_analytics_link_time_idx on public.click_analytics (affiliate_link_id, clicked_at desc);
create index click_analytics_product_time_idx on public.click_analytics (product_id, clicked_at desc);
create index click_analytics_clicked_at_brin on public.click_analytics using brin (clicked_at);

-- -----------------------------------------------------------------------------
-- settings: admin-managed key/value configuration (never secrets)
-- -----------------------------------------------------------------------------
create table public.settings (
  key text primary key,
  value jsonb not null,
  description text,
  updated_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint settings_key_format check (
    key ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$' and char_length(key) <= 100
  ),
  constraint settings_description_length check (description is null or char_length(description) <= 500)
);

comment on table public.settings is 'Application settings. Do NOT store secrets here; use environment variables or private tables.';

create or replace function private.set_updated_by()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select auth.uid()) is not null then
    new.updated_by := (select auth.uid());
  end if;
  return new;
end;
$$;

revoke all on function private.set_updated_by() from public, anon, authenticated;

create trigger set_updated_at
  before update on public.settings
  for each row execute function public.set_updated_at();
create trigger set_updated_by
  before insert or update on public.settings
  for each row execute function private.set_updated_by();

-- Production defaults (safe, non-secret). Existing values are never overwritten.
insert into public.settings (key, value, description) values
  ('automations.enabled', 'false'::jsonb, 'Global switch for all Instagram automations.'),
  ('messages.max_attempts', '3'::jsonb, 'Default delivery attempts for queued replies.'),
  ('webhooks.retention_days', '30'::jsonb, 'Days to keep raw webhook events before cleanup.'),
  ('messages.retention_days', '90'::jsonb, 'Days to keep message logs before cleanup.'),
  ('analytics.retention_days', '365'::jsonb, 'Days to keep click analytics rows.')
on conflict (key) do nothing;

-- -----------------------------------------------------------------------------
-- audit_logs: append-only record of admin data changes
-- -----------------------------------------------------------------------------
create table public.audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid references public.profiles (id) on delete set null,
  actor_type text not null default 'system',
  action text not null,
  table_name text,
  record_id text,
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz not null default now(),

  constraint audit_logs_actor_type_valid check (actor_type in ('admin', 'system')),
  constraint audit_logs_action_format check (action ~ '^[a-z_]+(\.[a-z_]+)?$' and char_length(action) <= 100)
);

comment on table public.audit_logs is 'Append-only audit trail written by triggers. Admin read-only.';

create index audit_logs_created_at_idx on public.audit_logs (created_at desc);
create index audit_logs_record_idx on public.audit_logs (table_name, record_id);
create index audit_logs_actor_idx on public.audit_logs (actor_id);

-- Generic row audit trigger. SECURITY DEFINER so it can write audit_logs,
-- which no API role can insert into directly.
create or replace function private.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid;
  v_old jsonb;
  v_new jsonb;
begin
  select p.id into v_actor from public.profiles p where p.id = (select auth.uid());

  if tg_op in ('UPDATE', 'DELETE') then
    v_old := to_jsonb(old);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    v_new := to_jsonb(new);
  end if;

  -- Skip no-op updates (ignoring updated_at).
  if tg_op = 'UPDATE' and (v_old - 'updated_at') = (v_new - 'updated_at') then
    return null;
  end if;

  insert into public.audit_logs (actor_id, actor_type, action, table_name, record_id, old_data, new_data)
  values (
    v_actor,
    case when v_actor is null then 'system' else 'admin' end,
    lower(tg_op),
    tg_table_name,
    coalesce(v_new ->> 'id', v_old ->> 'id', v_new ->> 'key', v_old ->> 'key'),
    v_old,
    v_new
  );
  return null;
end;
$$;

revoke all on function private.audit_row_change() from public, anon, authenticated;

create trigger audit_row_change after insert or update or delete on public.profiles
  for each row execute function private.audit_row_change();
create trigger audit_row_change after insert or update or delete on public.products
  for each row execute function private.audit_row_change();
create trigger audit_row_change after insert or update or delete on public.affiliate_links
  for each row execute function private.audit_row_change();
create trigger audit_row_change after insert or update or delete on public.instagram_accounts
  for each row execute function private.audit_row_change();
create trigger audit_row_change after insert or update or delete on public.automations
  for each row execute function private.audit_row_change();
create trigger audit_row_change after insert or update or delete on public.settings
  for each row execute function private.audit_row_change();

-- -----------------------------------------------------------------------------
-- Privileges and RLS
-- -----------------------------------------------------------------------------
alter table public.click_analytics enable row level security;
alter table public.settings enable row level security;
alter table public.audit_logs enable row level security;

revoke all on table public.click_analytics, public.settings, public.audit_logs from anon, authenticated;
grant all on table public.click_analytics, public.settings, public.audit_logs to service_role;

grant select, delete on table public.click_analytics to authenticated;
grant select, insert, update, delete on table public.settings to authenticated;
grant select on table public.audit_logs to authenticated;

create policy "Admins read click analytics"
  on public.click_analytics for select to authenticated
  using ((select private.is_admin()));
create policy "Admins delete click analytics"
  on public.click_analytics for delete to authenticated
  using ((select private.is_admin()));

create policy "Admins manage settings"
  on public.settings for all to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

create policy "Admins read audit logs"
  on public.audit_logs for select to authenticated
  using ((select private.is_admin()));
