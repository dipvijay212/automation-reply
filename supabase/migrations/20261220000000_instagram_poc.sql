-- =============================================================================
-- Instagram proof of concept (Instagram API with Instagram Login)
--
-- OAuth states, atomic connection storage, one test private reply per comment,
-- and a guard that keeps automations off until the whole workflow has worked
-- against Meta's real API.
--
-- The *_instagram_* functions are for Edge Functions (service role) only. They
-- exist because the Data API doesn't expose the private schema.
-- =============================================================================

alter table public.instagram_accounts
  add column permissions text[] not null default '{}'::text[],
  add column webhook_fields text[] not null default '{}'::text[],
  add column webhook_subscribed_at timestamptz;

comment on column public.instagram_accounts.permissions is 'Permissions Meta reported as granted when the account was connected.';
comment on column public.instagram_accounts.webhook_subscribed_at is 'When Meta last confirmed the subscribed_apps call. Reset on every new connection.';

-- -----------------------------------------------------------------------------
-- OAuth state: single use, 10 minutes, stored hashed
-- -----------------------------------------------------------------------------
create table private.instagram_oauth_states (
  state_hash text primary key check (state_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid not null references public.profiles (id) on delete cascade,
  expires_at timestamptz not null default now() + interval '10 minutes'
);
alter table private.instagram_oauth_states enable row level security;
revoke all on table private.instagram_oauth_states from public, anon, authenticated;
grant select, insert, delete on table private.instagram_oauth_states to service_role;

create or replace function public.create_instagram_oauth_state(p_state_hash text, p_user_id uuid)
returns void
language sql
set search_path = ''
as $$
  delete from private.instagram_oauth_states where expires_at < now();
  insert into private.instagram_oauth_states (state_hash, created_by)
  values (p_state_hash, p_user_id);
$$;

-- True once, and only while the user who started the login is still an admin.
create or replace function public.consume_instagram_oauth_state(p_state_hash text)
returns boolean
language sql
set search_path = ''
as $$
  with used as (
    delete from private.instagram_oauth_states
    where state_hash = p_state_hash
    returning created_by, expires_at
  )
  select exists (
    select 1
    from used
    join public.profiles p on p.id = used.created_by
    where used.expires_at >= now() and p.role = 'admin'
  );
$$;

-- -----------------------------------------------------------------------------
-- Connection: account row and token change together. One account at a time.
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
set search_path = ''
as $$
declare
  account_id uuid;
begin
  update public.instagram_accounts
  set is_active = false
  where is_active and ig_user_id <> p_ig_user_id;

  delete from private.instagram_tokens t
  using public.instagram_accounts a
  where a.id = t.instagram_account_id and a.ig_user_id <> p_ig_user_id;

  insert into public.instagram_accounts as a
    (ig_user_id, username, display_name, profile_picture_url, account_type, permissions,
     token_expires_at, is_active, connected_at, last_synced_at)
  values
    (p_ig_user_id, p_username, left(p_display_name, 100), p_profile_picture_url, p_account_type,
     p_permissions, p_expires_at, true, now(), now())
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
      webhook_fields = '{}',
      webhook_subscribed_at = null
  returning a.id into account_id;

  insert into private.instagram_tokens (instagram_account_id, access_token, scopes, expires_at, refreshed_at)
  values (account_id, p_access_token, p_permissions, p_expires_at, now())
  on conflict (instagram_account_id) do update
  set access_token = excluded.access_token,
      token_type = 'long_lived',
      scopes = excluded.scopes,
      expires_at = excluded.expires_at,
      refreshed_at = excluded.refreshed_at;

  return account_id;
end;
$$;

create or replace function public.save_instagram_token(
  p_account_id uuid,
  p_access_token text,
  p_expires_at timestamptz
)
returns void
language sql
set search_path = ''
as $$
  update private.instagram_tokens
  set access_token = p_access_token, expires_at = p_expires_at, refreshed_at = now()
  where instagram_account_id = p_account_id;
  update public.instagram_accounts set token_expires_at = p_expires_at where id = p_account_id;
$$;

create or replace function public.get_instagram_connection()
returns table (
  account_id uuid,
  ig_user_id text,
  username text,
  access_token text,
  permissions text[],
  expires_at timestamptz,
  refreshed_at timestamptz
)
language sql
stable
set search_path = ''
as $$
  select a.id, a.ig_user_id, a.username, t.access_token, t.scopes, t.expires_at, t.refreshed_at
  from public.instagram_accounts a
  join private.instagram_tokens t on t.instagram_account_id = a.id
  where a.is_active
  order by a.connected_at desc
  limit 1;
$$;

-- -----------------------------------------------------------------------------
-- Test private replies: at most one per comment, ever
--   sending  claimed; if it stays here the outcome was never recorded
--   failed   Meta refused it, so nothing was sent and a retry is allowed
--   unknown  no clear answer from Meta: it may have been sent, never retried
-- -----------------------------------------------------------------------------
create table public.instagram_test_replies (
  id uuid primary key default gen_random_uuid(),
  instagram_account_id uuid not null references public.instagram_accounts (id) on delete cascade,
  webhook_event_id uuid references public.webhook_events (id) on delete set null,
  comment_id text not null,
  requested_by uuid references public.profiles (id) on delete set null,
  message_text text not null,
  status text not null default 'sending',
  recipient_id text,
  message_id text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint instagram_test_replies_comment_id_key unique (comment_id),
  constraint instagram_test_replies_status_valid check (status in ('sending', 'sent', 'failed', 'unknown')),
  constraint instagram_test_replies_sent_has_id check (status <> 'sent' or message_id is not null),
  -- This workflow tests the API. It must not be used for promotion.
  constraint instagram_test_replies_no_links check (message_text !~* '(https?:|www\.|\{\{)')
);
comment on table public.instagram_test_replies is 'Private replies sent by the proof of concept. Contains customer data: admin read/delete only.';

create index instagram_test_replies_account_idx on public.instagram_test_replies (instagram_account_id);
create index instagram_test_replies_event_idx on public.instagram_test_replies (webhook_event_id);

create trigger set_updated_at
  before update on public.instagram_test_replies
  for each row execute function public.set_updated_at();

alter table public.instagram_test_replies enable row level security;
revoke all on table public.instagram_test_replies from anon, authenticated;
grant select, delete on table public.instagram_test_replies to authenticated;
grant all on table public.instagram_test_replies to service_role;

create policy "Admins read instagram test replies"
  on public.instagram_test_replies for select to authenticated
  using ((select private.is_admin()));
create policy "Admins delete instagram test replies"
  on public.instagram_test_replies for delete to authenticated
  using ((select private.is_admin()));

-- Returns the reply's id, or null when the event isn't a real, recent,
-- unanswered comment on the connected account.
create or replace function public.claim_instagram_test_reply(
  p_event_id uuid,
  p_user_id uuid,
  p_message_text text
)
returns uuid
language sql
set search_path = ''
as $$
  insert into public.instagram_test_replies as r
    (instagram_account_id, webhook_event_id, comment_id, requested_by, message_text)
  select a.id, e.id, e.payload -> 'value' ->> 'id', p_user_id, p_message_text
  from public.webhook_events e
  join public.instagram_accounts a on a.id = e.instagram_account_id
  where e.id = p_event_id
    and e.field = 'comments'
    and e.signature_valid
    and e.status = 'received'
    and e.received_at > now() - interval '7 days'
    and e.ig_entry_id = a.ig_user_id
    and a.is_active
  on conflict (comment_id) do update
  set status = 'sending', error_message = null, requested_by = excluded.requested_by,
      webhook_event_id = excluded.webhook_event_id, message_text = excluded.message_text
  where r.status = 'failed'
  returning r.id;
$$;

create or replace function public.finish_instagram_test_reply(
  p_reply_id uuid,
  p_status text,
  p_recipient_id text default null,
  p_message_id text default null,
  p_error text default null
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  reply public.instagram_test_replies;
begin
  update public.instagram_test_replies
  set status = p_status, recipient_id = p_recipient_id, message_id = p_message_id,
      error_message = left(p_error, 2000)
  where id = p_reply_id and status = 'sending'
  returning * into reply;
  if not found then
    raise exception 'test reply is not being sent';
  end if;

  update public.webhook_events
  set status = case p_status when 'sent' then 'processed' when 'unknown' then 'failed' else status end,
      processed_at = case when p_status = 'sent' then now() end,
      attempts = attempts + 1,
      last_error = left(p_error, 2000)
  where id = reply.webhook_event_id;

  insert into public.message_logs
    (instagram_account_id, direction, message_type, counterpart_id, ig_object_id, message_text,
     status, error_message)
  values
    (reply.instagram_account_id, 'outbound', 'private_reply', p_recipient_id,
     coalesce(p_message_id, reply.comment_id), reply.message_text,
     case p_status when 'sent' then 'sent' else 'failed' end, left(p_error, 2000));
end;
$$;

-- -----------------------------------------------------------------------------
-- Automations stay off until the proof of concept has succeeded (DK020).
-- Each automation also needs a link approved for Instagram DM (DK010).
-- -----------------------------------------------------------------------------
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
revoke all on function private.instagram_poc_passed() from public, anon;
grant execute on function private.instagram_poc_passed() to authenticated, service_role;

create or replace function private.guard_automations_setting()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.key = 'automations.enabled'
    and new.value is distinct from 'false'::jsonb
    and not private.instagram_poc_passed() then
    raise exception 'the Instagram proof of concept has not succeeded yet' using errcode = 'DK020';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_automations_setting() from public, anon, authenticated;

create trigger guard_automations_setting
  before insert or update on public.settings
  for each row execute function private.guard_automations_setting();

-- -----------------------------------------------------------------------------
-- Service role only
-- -----------------------------------------------------------------------------
do $$
declare
  fn regprocedure;
begin
  foreach fn in array array[
    'public.create_instagram_oauth_state(text, uuid)',
    'public.consume_instagram_oauth_state(text)',
    'public.save_instagram_connection(text, text, text, text, text, text[], text, timestamptz)',
    'public.save_instagram_token(uuid, text, timestamptz)',
    'public.get_instagram_connection()',
    'public.claim_instagram_test_reply(uuid, uuid, text)',
    'public.finish_instagram_test_reply(uuid, text, text, text, text)'
  ]::regprocedure[]
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
