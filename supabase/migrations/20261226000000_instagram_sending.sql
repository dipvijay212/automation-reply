-- =============================================================================
-- Sending replies through Meta's API
--
--   queued      waiting, or waiting for another try
--   processing  held by a worker
--   sent        Meta accepted it and returned an ID. Says nothing about reading
--   failed      not sent, and won't be
--   unknown     no clear answer from Meta: it may have been sent. Never retried
--   cancelled   no longer allowed, so it was never sent
-- =============================================================================
alter table public.instagram_accounts add column sending_paused_until timestamptz;
comment on column public.instagram_accounts.sending_paused_until is 'Meta reported a rate limit: nothing is sent before this.';

alter table public.message_queue
  drop constraint message_queue_status_valid,
  add constraint message_queue_status_valid check (
    status in ('queued', 'processing', 'sent', 'failed', 'unknown', 'cancelled')
  ),
  add column send_started_at timestamptz,
  add column meta_message_id text,
  add constraint message_queue_sent_has_id check (status <> 'sent' or meta_message_id is not null)
    not valid;
comment on column public.message_queue.send_started_at is 'Set right before the call to Meta. A worker that dies after this may have sent it.';
comment on column public.message_queue.meta_message_id is 'Message or comment ID returned by Meta, the proof that it was accepted.';

create index message_queue_send_started_idx
  on public.message_queue (instagram_account_id, send_started_at)
  where message_type = 'private_reply';

alter table public.message_logs
  add column details jsonb,
  add constraint message_logs_details_object check (
    details is null or (jsonb_typeof(details) = 'object' and pg_column_size(details) <= 8192)
  );
comment on column public.message_logs.details is 'Request and response metadata without tokens, text or usernames.';

-- -----------------------------------------------------------------------------
-- Why a job may no longer be sent, or null. Asked when a worker takes the job
-- and again right before the call.
-- -----------------------------------------------------------------------------
create function private.queue_job_blocker(p_job public.message_queue)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when p_job.expires_at <= now() then 'reply_window_expired'
    when not exists (
      select 1 from public.settings g
      where g.key = 'automations.enabled' and g.value = 'true'::jsonb
    ) then 'automations_off'
    -- The automation was paused or deleted after it queued this.
    when p_job.webhook_event_id is not null and p_job.automation_id is null then 'automation_inactive'
    when exists (
      select 1 from public.automations x where x.id = p_job.automation_id and not x.is_enabled
    ) then 'automation_inactive'
    when exists (
      select 1 from public.automations x join public.products p on p.id = x.product_id
      where x.id = p_job.automation_id and (not p.is_active or p.archived_at is not null)
    ) then 'product_inactive'
    when private.queue_job_blocked(p_job.automation_id, p_job.message_type, p_job.message_text)
      then 'dm_not_approved'
  end;
$$;

-- The one place where a job ends. Keeps queue, event and log consistent, and
-- queues the public reply only after Meta accepted the private one.
create function private.close_queue_job(
  p_job public.message_queue,
  p_status text,
  p_reason_code text,
  p_error text,
  p_message_id text default null,
  p_recipient_id text default null,
  p_details jsonb default null
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  update public.message_queue
  set status = p_status, reason_code = p_reason_code, last_error = left(p_error, 2000),
      meta_message_id = p_message_id, locked_at = null,
      sent_at = case when p_status = 'sent' then now() end
  where id = p_job.id;

  insert into public.message_logs
    (instagram_account_id, automation_id, message_queue_id, direction, message_type, counterpart_id,
     ig_object_id, message_text, status, error_code, error_message, details)
  values
    (p_job.instagram_account_id, p_job.automation_id, p_job.id, 'outbound', p_job.message_type,
     p_recipient_id, coalesce(p_message_id, p_job.recipient_id), p_job.message_text,
     case p_status when 'sent' then 'sent' when 'cancelled' then 'skipped' else 'failed' end,
     case when p_status <> 'sent' then p_reason_code end, left(p_error, 2000), p_details);

  if p_job.message_type = 'private_reply' then
    update public.webhook_events
    set status = case p_status when 'sent' then 'processed' when 'cancelled' then 'ignored' else 'failed' end,
        reason_code = p_reason_code,
        last_error = case when p_status = 'sent' then 'Meta accepted the private reply'
                          else left(p_error, 2000) end
    where id = p_job.webhook_event_id;

    if p_status = 'sent' and p_job.public_reply_text is not null then
      insert into public.message_queue
        (instagram_account_id, automation_id, webhook_event_id, message_type, recipient_id,
         message_text, idempotency_key, max_attempts, expires_at)
      values
        (p_job.instagram_account_id, p_job.automation_id, p_job.webhook_event_id, 'comment_reply',
         p_job.recipient_id, p_job.public_reply_text, 'comment_reply:' || p_job.recipient_id,
         p_job.max_attempts, now() + interval '1 day')
      on conflict do nothing;
    end if;
  elsif p_job.message_type = 'comment_reply' and p_status <> 'sent' then
    update public.webhook_events
    set last_error = left('Meta accepted the private reply. The public reply was not posted: ' || p_error, 2000)
    where id = p_job.webhook_event_id;
  end if;
end;
$$;

create function private.cancel_queue_job(p_job public.message_queue, p_reason_code text)
returns void
language sql
set search_path = ''
as $$
  select private.close_queue_job(p_job, 'cancelled', p_reason_code, case p_reason_code
    when 'reply_window_expired' then 'It is too late to send this reply.'
    when 'automations_off' then 'Automations were switched off before it was sent.'
    when 'automation_inactive' then 'The automation was paused or deleted before it was sent.'
    when 'product_inactive' then 'The product became inactive before it was sent.'
    else 'Affiliate link is not approved for this channel.'
  end);
$$;

revoke all on function private.queue_job_blocker(public.message_queue) from public, anon, authenticated;
revoke all on function private.close_queue_job(public.message_queue, text, text, text, text, text, jsonb)
  from public, anon, authenticated;
revoke all on function private.cancel_queue_job(public.message_queue, text)
  from public, anon, authenticated;
grant execute on function private.queue_job_blocker(public.message_queue) to service_role;
grant execute on function private.close_queue_job(public.message_queue, text, text, text, text, text, jsonb)
  to service_role;
grant execute on function private.cancel_queue_job(public.message_queue, text) to service_role;

-- -----------------------------------------------------------------------------
-- Worker functions
-- -----------------------------------------------------------------------------
-- Differs from before: a job whose worker died during the call is closed as
-- 'unknown' instead of being sent again, and rate limits are respected.
create or replace function public.claim_message_queue_batch(
  p_limit integer default 10,
  p_lock_timeout interval default interval '5 minutes'
)
returns setof public.message_queue
language plpgsql
set search_path = ''
as $$
declare
  v_job public.message_queue;
  v_reason text;
begin
  for v_job in
    select * from public.message_queue c
    where (c.status = 'queued' and c.scheduled_at <= now())
      or (c.status = 'processing' and c.locked_at < now() - p_lock_timeout)
    order by c.scheduled_at
    limit 200
    for update skip locked
  loop
    if v_job.status = 'processing' and v_job.send_started_at >= v_job.locked_at then
      perform private.close_queue_job(v_job, 'unknown', 'no_clear_answer',
        'The worker stopped during the call to Meta, so it may have been sent. It will not be sent again.');
    elsif v_job.attempts >= v_job.max_attempts then
      perform private.close_queue_job(v_job, 'failed', 'too_many_attempts', 'Gave up after the last attempt.');
    else
      v_reason := private.queue_job_blocker(v_job);
      if v_reason is not null then
        perform private.cancel_queue_job(v_job, v_reason);
      end if;
    end if;
  end loop;

  return query
  update public.message_queue q
  set status = 'processing', locked_at = now(), attempts = q.attempts + 1
  where q.id in (
    select c.id
    from public.message_queue c
    join public.instagram_accounts a on a.id = c.instagram_account_id and a.is_active
    where c.attempts < c.max_attempts
      and (
        (c.status = 'queued' and c.scheduled_at <= now())
        or (c.status = 'processing' and c.locked_at < now() - p_lock_timeout
          and (c.send_started_at is null or c.send_started_at < c.locked_at))
      )
      and (a.sending_paused_until is null or a.sending_paused_until <= now())
      -- Meta allows 750 private replies an hour per account. Stay below it.
      and (c.message_type <> 'private_reply' or (
        select count(*) from public.message_queue r
        where r.instagram_account_id = a.id and r.message_type = 'private_reply'
          and r.send_started_at > now() - interval '1 hour'
      ) < 700)
      and private.queue_job_blocker(c) is null
    order by c.scheduled_at
    limit least(greatest(coalesce(p_limit, 10), 1), 100)
    for update of c skip locked
  )
  returning q.*;
end;
$$;
comment on function public.claim_message_queue_batch(integer, interval) is
  'Worker-only: closes due jobs that may not be sent, then marks up to p_limit jobs as processing and returns them.';

-- Call right before the request to Meta, and only send when it returns true.
create function public.begin_message_send(p_id uuid, p_attempt integer)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_job public.message_queue;
  v_reason text;
begin
  select * into v_job from public.message_queue
  where id = p_id and status = 'processing' and attempts = p_attempt
    and (send_started_at is null or send_started_at < locked_at)
  for update;
  if not found then
    return false;
  end if;
  if not exists (
    select 1 from public.instagram_accounts a where a.id = v_job.instagram_account_id and a.is_active
  ) then
    v_reason := 'automations_off';
  end if;
  v_reason := coalesce(v_reason, private.queue_job_blocker(v_job));
  if v_reason is not null then
    perform private.cancel_queue_job(v_job, v_reason);
    return false;
  end if;
  update public.message_queue set send_started_at = now() where id = p_id;
  return true;
end;
$$;

-- Records the result of one attempt. With p_retry_at the job waits for another
-- try, unless it was the last one or would be too late: then it has failed.
-- Returns the new status, or null when this claim is no longer valid.
create function public.finish_message(
  p_id uuid,
  p_attempt integer,
  p_status text,
  p_reason_code text,
  p_error text default null,
  p_retry_at timestamptz default null,
  p_message_id text default null,
  p_recipient_id text default null,
  p_details jsonb default null,
  p_pause_until timestamptz default null
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_job public.message_queue;
begin
  if p_status not in ('sent', 'failed', 'unknown') then
    raise exception 'invalid result';
  end if;
  select * into v_job from public.message_queue
  where id = p_id and status = 'processing' and attempts = p_attempt
  for update;
  if not found then
    return null;
  end if;

  if p_pause_until is not null then
    update public.instagram_accounts
    set sending_paused_until = greatest(sending_paused_until, p_pause_until)
    where id = v_job.instagram_account_id;
  end if;

  if p_status = 'failed' and p_retry_at is not null and v_job.attempts < v_job.max_attempts
    and (v_job.expires_at is null or p_retry_at < v_job.expires_at) then
    update public.message_queue
    set status = 'queued', scheduled_at = p_retry_at, locked_at = null,
        reason_code = p_reason_code, last_error = left(p_error, 2000)
    where id = p_id;
    insert into public.message_logs
      (instagram_account_id, automation_id, message_queue_id, direction, message_type, ig_object_id,
       status, error_code, error_message, details)
    values
      (v_job.instagram_account_id, v_job.automation_id, v_job.id, 'outbound', v_job.message_type,
       v_job.recipient_id, 'failed', p_reason_code, left(p_error, 2000), p_details);
    return 'queued';
  end if;

  -- It worked, so an earlier permission problem is solved.
  if p_status = 'sent' then
    update public.instagram_accounts set permission_error = null
    where id = v_job.instagram_account_id and permission_error is not null;
  end if;
  perform private.close_queue_job(
    v_job, p_status, p_reason_code, p_error, p_message_id, p_recipient_id, p_details);
  return p_status;
end;
$$;

do $$
declare
  fn regprocedure;
begin
  foreach fn in array array[
    'public.begin_message_send(uuid, integer)',
    'public.finish_message(uuid, integer, text, text, text, timestamptz, text, text, jsonb, timestamptz)'
  ]::regprocedure[]
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- Test replies: as before, but the event also gets a reason code
-- -----------------------------------------------------------------------------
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
      reason_code = case p_status when 'sent' then 'test_reply_sent' when 'unknown' then 'no_clear_answer'
                                  else reason_code end,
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
