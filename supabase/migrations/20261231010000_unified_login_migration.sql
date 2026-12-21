-- =============================================================================
-- Migrate Instagram integration schema & guards to Meta Unified Login
-- (Business Integration System User access tokens on graph.facebook.com)
--
-- Preserves all existing tables, Vault secrets, and historical records.
-- =============================================================================

-- 1. Allow non-expiring System User tokens in private.instagram_tokens.
alter table private.instagram_tokens
  drop constraint if exists instagram_tokens_token_type_valid,
  add constraint instagram_tokens_token_type_valid check (
    token_type in ('short_lived', 'long_lived', 'system_user')
  );

-- 2. Save connection with automatic system_user vs long_lived token_type.
create or replace function public.save_instagram_connection(
  p_ig_user_id text,
  p_username text,
  p_display_name text,
  p_profile_picture_url text,
  p_account_type text,
  p_permissions text[],
  p_access_token text,
  p_expires_at timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account_id uuid;
  v_secret_id uuid;
  v_token_type text := case when p_expires_at is null then 'system_user' else 'long_lived' end;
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
      (instagram_account_id, secret_id, token_type, scopes, expires_at, refreshed_at)
    values (v_account_id, v_secret_id, v_token_type, p_permissions, p_expires_at, now());
  else
    perform vault.update_secret(v_secret_id, p_access_token);
    update private.instagram_tokens
    set connection_id = gen_random_uuid(), token_type = v_token_type, scopes = p_permissions,
        expires_at = p_expires_at, refreshed_at = now()
    where instagram_account_id = v_account_id;
  end if;

  return v_account_id;
end;
$$;

-- 3. Unified Login permissions and non-expiring token_expires_at (null) support in POC gate.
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
      and (a.token_expires_at is null or a.token_expires_at > now())
      and a.health = 'ok'
      and a.permission_error is null
      and a.webhook_subscribed_at is not null
      and a.permissions @> array[
        'instagram_basic',
        'instagram_manage_comments',
        'instagram_manage_messages'
      ]
      and exists (
        select 1 from public.instagram_test_replies r
        where r.instagram_account_id = a.id and r.status = 'sent'
      )
  );
$$;

-- 4. Keep daily connection health checks running for non-expiring System User tokens.
create or replace function private.run_token_refresh()
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.instagram_accounts a
    where a.is_active
      and (a.token_expires_at is null or a.token_expires_at > now())
      and a.health <> 'token_invalid'
  ) then
    return false;
  end if;
  perform private.call_edge_function('refresh-instagram-token');
  return true;
end;
$$;

-- 5. Allow manual retries of eligible failed jobs when using a non-expiring System User token.
create or replace function public.retry_failed_message(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.message_queue;
  v_reason text;
begin
  if not private.is_admin() then
    raise exception 'permission denied: admin only' using errcode = '42501';
  end if;

  select * into v_job from public.message_queue
  where id = p_id and status = 'failed'
  for update;
  if not found then
    raise exception 'this message is not a failed job' using errcode = 'DK030';
  end if;

  if v_job.reason_code in (
    'reply_window_expired', 'comment_not_found', 'comment_not_eligible',
    'recipient_unavailable', 'handled_by_other_app', 'unsupported_message',
    'invalid_request', 'no_clear_answer', 'not_sent'
  ) then
    raise exception 'this failure is not eligible for retry'
      using errcode = 'DK032', detail = coalesce(v_job.reason_code, 'ineligible');
  end if;

  if v_job.attempts >= 10 then
    v_reason := 'too_many_attempts';
  else
    v_reason := private.queue_job_blocker(v_job);
  end if;

  if v_reason is null and exists (
    select 1 from public.instagram_accounts a
    where a.id = v_job.instagram_account_id
      and (not a.is_active or a.health = 'token_invalid'
           or (a.token_expires_at is not null and a.token_expires_at <= now()))
  ) then
    v_reason := 'invalid_connection';
  end if;

  if v_reason is not null then
    raise exception 'it may not be sent any more' using errcode = 'DK031', detail = v_reason;
  end if;

  update public.message_queue
  set status = 'pending',
      reason_code = 'reply_queued',
      last_error = 'Queued for retry by admin',
      completed_at = null,
      lease_expires_at = null,
      next_attempt_at = now(),
      max_attempts = v_job.attempts + 1
  where id = p_id;

  if v_job.message_type = 'private_reply' and v_job.webhook_event_id is not null then
    update public.webhook_events
    set status = 'processed',
        reason_code = 'reply_queued',
        last_error = 'Private reply queued for retry by admin'
    where id = v_job.webhook_event_id;
  end if;

  insert into public.audit_logs
    (actor_id, actor_type, action, table_name, record_id, old_data, new_data)
  values (
    (select auth.uid()),
    'admin',
    'retry_job',
    'message_queue',
    p_id::text,
    jsonb_build_object('status', v_job.status, 'reason_code', v_job.reason_code, 'attempts', v_job.attempts),
    jsonb_build_object('status', 'pending', 'max_attempts', v_job.attempts + 1)
  );
end;
$$;
