-- =============================================================================
-- Instagram account integration
--
-- * Access tokens move into Supabase Vault (encrypted at rest). The private
--   table keeps only a reference, and deleting it deletes the secret.
-- * Connection health, refresh and disconnect.
-- * The admin reads connection data; only Edge Functions change it, so the
--   status on screen is always what Meta answered.
-- =============================================================================

do $$
begin
  if to_regnamespace('vault') is null then
    create extension supabase_vault with schema vault;
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Tokens: from a plain column to Vault
-- -----------------------------------------------------------------------------
alter table private.instagram_tokens
  add column secret_id uuid,
  -- New for every login, so a slow check or refresh that started before a
  -- reconnect can't overwrite the new connection.
  add column connection_id uuid not null default gen_random_uuid() unique;

update private.instagram_tokens
set secret_id = vault.create_secret(
  access_token, 'instagram_token_' || instagram_account_id, 'Instagram access token');

alter table private.instagram_tokens
  alter column secret_id set not null,
  drop column access_token;

comment on table private.instagram_tokens is 'Reference to the Instagram access token in Supabase Vault, plus its expiry. Service role only.';

create or replace function private.delete_instagram_secret()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets where id = old.secret_id;
  return null;
end;
$$;
revoke all on function private.delete_instagram_secret() from public, anon, authenticated;

create trigger delete_instagram_secret
  after delete on private.instagram_tokens
  for each row execute function private.delete_instagram_secret();

-- Only the functions below touch tokens.
revoke all on table private.instagram_tokens from service_role;

-- -----------------------------------------------------------------------------
-- Connection health
-- -----------------------------------------------------------------------------
alter table public.instagram_accounts
  add column health text not null default 'ok',
  add column health_error text,
  add column permission_error text,
  add column last_checked_at timestamptz,
  add column token_refreshed_at timestamptz,
  add column disconnected_at timestamptz,
  add constraint instagram_accounts_health_valid check (
    health in ('ok', 'unreachable', 'permission_denied', 'token_invalid')
  ),
  add constraint instagram_accounts_error_length check (
    char_length(health_error) <= 1000 and char_length(permission_error) <= 1000
  );

comment on column public.instagram_accounts.health is 'Result of the last account check. unreachable = Meta gave no clear answer, so the state is not known.';
comment on column public.instagram_accounts.permission_error is 'Meta refused an action for lack of permission or access level. Cleared when such an action works again.';

update public.instagram_accounts
set last_checked_at = last_synced_at, token_refreshed_at = connected_at
where is_active;

revoke insert, update, delete on table public.instagram_accounts from authenticated;

-- -----------------------------------------------------------------------------
-- OAuth state: only the latest login works, and a reconnect is tied to the
-- account that is connected now
-- -----------------------------------------------------------------------------
alter table private.instagram_oauth_states add column expected_ig_user_id text;

create or replace function public.create_instagram_oauth_state(p_state_hash text, p_user_id uuid)
returns void
language sql
set search_path = ''
as $$
  delete from private.instagram_oauth_states where created_by = p_user_id or expires_at < now();
  insert into private.instagram_oauth_states (state_hash, created_by, expected_ig_user_id)
  values (
    p_state_hash,
    p_user_id,
    (select ig_user_id from public.instagram_accounts where is_active
     order by connected_at desc limit 1)
  );
$$;

-- One row when the state is valid (it is used up either way), otherwise none.
drop function public.consume_instagram_oauth_state(text);
create function public.consume_instagram_oauth_state(p_state_hash text)
returns table (expected_ig_user_id text)
language sql
set search_path = ''
as $$
  with used as (
    delete from private.instagram_oauth_states s
    where s.state_hash = p_state_hash
    returning s.created_by, s.expires_at, s.expected_ig_user_id
  )
  select used.expected_ig_user_id
  from used
  join public.profiles p on p.id = used.created_by
  where used.expires_at >= now() and p.role = 'admin';
$$;

-- -----------------------------------------------------------------------------
-- Connection functions. SECURITY DEFINER because only the owner reads Vault.
-- -----------------------------------------------------------------------------
create or replace function public.save_instagram_connection(
  p_ig_user_id text,
  p_username text,
  p_display_name text,
  p_profile_picture_url text,
  p_account_type text,
  p_permissions text[],
  p_access_token text,
  p_expires_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account_id uuid;
  v_secret_id uuid;
begin
  if char_length(coalesce(p_access_token, '')) not between 20 and 4096 then
    raise exception 'the access token has an unexpected length';
  end if;

  update public.instagram_accounts
  set is_active = false, disconnected_at = now()
  where is_active and ig_user_id <> p_ig_user_id;

  delete from private.instagram_tokens t
  using public.instagram_accounts a
  where a.id = t.instagram_account_id and a.ig_user_id <> p_ig_user_id;

  insert into public.instagram_accounts as a
    (ig_user_id, username, display_name, profile_picture_url, account_type, permissions,
     token_expires_at, is_active, connected_at, last_synced_at, last_checked_at, token_refreshed_at)
  values
    (p_ig_user_id, p_username, left(p_display_name, 100), p_profile_picture_url, p_account_type,
     p_permissions, p_expires_at, true, now(), now(), now(), now())
  on conflict (ig_user_id) do update
  set username = excluded.username,
      display_name = excluded.display_name,
      profile_picture_url = excluded.profile_picture_url,
      account_type = excluded.account_type,
      permissions = excluded.permissions,
      token_expires_at = excluded.token_expires_at,
      is_active = true,
      connected_at = now(),
      last_synced_at = now(),
      last_checked_at = now(),
      token_refreshed_at = now(),
      disconnected_at = null,
      health = 'ok',
      health_error = null,
      permission_error = null,
      webhook_fields = '{}',
      webhook_subscribed_at = null
  returning a.id into v_account_id;

  select secret_id into v_secret_id
  from private.instagram_tokens where instagram_account_id = v_account_id;

  if v_secret_id is null then
    v_secret_id := vault.create_secret(
      p_access_token, 'instagram_token_' || v_account_id, 'Instagram access token');
    insert into private.instagram_tokens
      (instagram_account_id, secret_id, scopes, expires_at, refreshed_at)
    values (v_account_id, v_secret_id, p_permissions, p_expires_at, now());
  else
    perform vault.update_secret(v_secret_id, p_access_token);
    update private.instagram_tokens
    set connection_id = gen_random_uuid(), scopes = p_permissions, expires_at = p_expires_at,
        refreshed_at = now()
    where instagram_account_id = v_account_id;
  end if;

  return v_account_id;
end;
$$;

drop function public.get_instagram_connection();
create function public.get_instagram_connection()
returns table (
  account_id uuid,
  connection_id uuid,
  ig_user_id text,
  username text,
  access_token text,
  permissions text[],
  expires_at timestamptz,
  refreshed_at timestamptz,
  health text
)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, t.connection_id, a.ig_user_id, a.username, s.decrypted_secret, t.scopes,
         t.expires_at, t.refreshed_at, a.health
  from public.instagram_accounts a
  join private.instagram_tokens t on t.instagram_account_id = a.id
  join vault.decrypted_secrets s on s.id = t.secret_id
  where a.is_active
  order by a.connected_at desc
  limit 1;
$$;

-- False when the account was reconnected or disconnected in the meantime.
drop function public.save_instagram_token(uuid, text, timestamptz);
create function public.save_instagram_token(
  p_connection_id uuid,
  p_access_token text,
  p_expires_at timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token private.instagram_tokens;
begin
  if char_length(coalesce(p_access_token, '')) not between 20 and 4096 then
    raise exception 'the access token has an unexpected length';
  end if;
  update private.instagram_tokens
  set expires_at = p_expires_at, refreshed_at = now()
  where connection_id = p_connection_id
  returning * into v_token;
  if not found then
    return false;
  end if;
  perform vault.update_secret(v_token.secret_id, p_access_token);
  update public.instagram_accounts
  set token_expires_at = p_expires_at, token_refreshed_at = now()
  where id = v_token.instagram_account_id;
  return true;
end;
$$;

create function public.record_instagram_health(
  p_connection_id uuid,
  p_health text,
  p_error text default null,
  p_username text default null,
  p_display_name text default null,
  p_profile_picture_url text default null,
  p_account_type text default null
)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.instagram_accounts a
  set health = p_health,
      health_error = left(p_error, 1000),
      last_checked_at = now(),
      last_synced_at = case when p_health = 'ok' then now() else a.last_synced_at end,
      username = coalesce(p_username, a.username),
      display_name = case when p_health = 'ok' then left(p_display_name, 100) else a.display_name end,
      profile_picture_url =
        case when p_health = 'ok' then p_profile_picture_url else a.profile_picture_url end,
      account_type = coalesce(p_account_type, a.account_type)
  from private.instagram_tokens t
  where t.connection_id = p_connection_id and a.id = t.instagram_account_id and a.is_active;
$$;

create function public.record_instagram_permission_error(p_connection_id uuid, p_error text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.instagram_accounts a
  set permission_error = left(p_error, 1000)
  from private.instagram_tokens t
  where t.connection_id = p_connection_id and a.id = t.instagram_account_id and a.is_active;
$$;

-- Deletes the token, cancels waiting replies and switches automations off.
-- The account row stays, because reels and logs refer to it.
create function public.disconnect_instagram()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
begin
  select coalesce(array_agg(id), '{}') into v_ids from public.instagram_accounts where is_active;

  delete from private.instagram_tokens;
  delete from private.instagram_oauth_states;

  update public.instagram_accounts
  set is_active = false, disconnected_at = now(), token_expires_at = null, permissions = '{}',
      webhook_fields = '{}', webhook_subscribed_at = null, health = 'ok', health_error = null,
      permission_error = null
  where id = any (v_ids);

  update public.message_queue
  set status = 'cancelled', last_error = 'Instagram was disconnected'
  where status = 'queued' and instagram_account_id = any (v_ids);

  update public.settings set value = 'false'::jsonb
  where key = 'automations.enabled' and value <> 'false'::jsonb;

  return cardinality(v_ids) > 0;
end;
$$;

do $$
declare
  fn regprocedure;
begin
  foreach fn in array array[
    'public.create_instagram_oauth_state(text, uuid)',
    'public.consume_instagram_oauth_state(text)',
    'public.save_instagram_connection(text, text, text, text, text, text[], text, timestamptz)',
    'public.get_instagram_connection()',
    'public.save_instagram_token(uuid, text, timestamptz)',
    'public.record_instagram_health(uuid, text, text, text, text, text, text)',
    'public.record_instagram_permission_error(uuid, text)',
    'public.disconnect_instagram()'
  ]::regprocedure[]
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;

-- A refused token or permission also keeps automations from being switched on.
create or replace function private.instagram_poc_passed()
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.instagram_accounts a
    where a.is_active
      and a.token_expires_at > now()
      and a.health = 'ok'
      and a.permission_error is null
      and a.webhook_subscribed_at is not null
      and a.permissions @> array[
        'instagram_business_basic',
        'instagram_business_manage_comments',
        'instagram_business_manage_messages'
      ]
      and exists (
        select 1 from public.instagram_test_replies r
        where r.instagram_account_id = a.id and r.status = 'sent'
      )
  );
$$;
