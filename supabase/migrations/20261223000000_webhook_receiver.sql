-- =============================================================================
-- Webhook receiver
--
-- An accepted event is stored and queued in one statement, so Meta gets its 200
-- only after the work is safe. The event row is the queue entry:
--
--   received   accepted, and no automation wants it
--   queued     accepted, waiting for the automation worker
--   processed  handled
--   ignored    not for us, our own message, deleted by the sender, or cancelled
--   failed     handling failed for good
-- =============================================================================
alter table public.webhook_events drop constraint webhook_events_status_valid;
update public.webhook_events set status = 'received' where status = 'processing';
alter table public.webhook_events
  add constraint webhook_events_status_valid check (
    status in ('received', 'queued', 'processed', 'ignored', 'failed')
  ),
  add column occurred_at timestamptz,
  add column delivery_count integer not null default 1,
  add column last_delivered_at timestamptz not null default now(),
  add column next_attempt_at timestamptz,
  add column locked_at timestamptz;

comment on table public.webhook_events is 'Events from Meta, reduced to the fields the app needs. Customer data: admin read/delete only; purge_webhook_events() applies the retention period.';
comment on column public.webhook_events.occurred_at is 'Time given by Meta, when usable. received_at is ours.';
comment on column public.webhook_events.delivery_count is 'Meta repeats deliveries; repeats are counted here, not stored again.';
comment on column public.webhook_events.locked_at is 'Set while a worker handles a queued event. An old lock means the worker died.';

drop index public.webhook_events_pending_idx;
create index webhook_events_queue_idx on public.webhook_events (next_attempt_at)
  where status = 'queued';

-- Stores one delivery. p_events items:
--   {field, account_id, ig_entry_id, dedupe_key, payload, occurred_at, ignored, deleted}
-- `ignored` is the reason not to act on it. `deleted` means the sender removed
-- the message: its stored content is erased and any waiting work is cancelled.
-- Events of an account that was disconnected meanwhile are dropped.
create function public.accept_webhook_events(p_events jsonb)
returns void
language plpgsql
set search_path = ''
as $$
begin
  insert into public.webhook_events as e
    (object_type, field, instagram_account_id, ig_entry_id, dedupe_key, payload, signature_valid,
     status, last_error, occurred_at, next_attempt_at)
  select
    'instagram', s.field, s.account_id, s.ig_entry_id, s.dedupe_key, s.payload, true,
    s.status, s.ignored, s.occurred_at, case when s.status = 'queued' then now() end
  from (
    select i.*,
      case
        when i.ignored is not null then 'ignored'
        when not exists (
          select 1 from public.settings g
          where g.key = 'automations.enabled' and g.value = 'true'::jsonb
        ) then 'received'
        when i.field = 'comments' and exists (
          select 1
          from public.automations x
          left join public.instagram_reels r on r.id = x.reel_id
          where x.is_enabled and x.trigger_type = 'comment'
            and (x.reel_id is null or r.ig_media_id in (
              i.payload #>> '{value,media,id}', i.payload #>> '{value,media,original_media_id}'
            ))
        ) then 'queued'
        when i.field = 'messages' and i.payload #>> '{value,text}' is not null and exists (
          select 1 from public.automations x where x.is_enabled and x.trigger_type = 'dm'
        ) then 'queued'
        else 'received'
      end as status
    from (
      -- One statement can't touch a row twice: merge repeats within a delivery.
      select distinct on (d.dedupe_key) d.*
      from jsonb_to_recordset(p_events) as d(
        field text, account_id uuid, ig_entry_id text, dedupe_key text, payload jsonb,
        occurred_at timestamptz, ignored text, deleted boolean
      )
      order by d.dedupe_key, coalesce(d.deleted, false) desc
    ) i
    where i.account_id is null
      or exists (select 1 from public.instagram_accounts a where a.id = i.account_id and a.is_active)
  ) s
  -- The same order in every delivery avoids deadlocks between parallel ones.
  order by s.dedupe_key
  on conflict (dedupe_key) do update
  set delivery_count = e.delivery_count + 1, last_delivered_at = now();

  update public.webhook_events e
  set payload = d.payload,
      status = case when e.status in ('received', 'queued') then 'ignored' else e.status end,
      last_error = d.ignored, next_attempt_at = null, locked_at = null
  from jsonb_to_recordset(p_events) as d(
    dedupe_key text, payload jsonb, ignored text, deleted boolean
  )
  where d.deleted and e.dedupe_key = d.dedupe_key;
end;
$$;

-- -----------------------------------------------------------------------------
-- Worker side. Nothing calls these yet: the sender is a separate module.
-- -----------------------------------------------------------------------------
-- Takes due events. `attempts` identifies this claim; pass it back to finish.
create function public.claim_webhook_events(
  p_limit integer default 10,
  p_lock_timeout interval default '5 minutes'
)
returns setof public.webhook_events
language plpgsql
set search_path = ''
as $$
begin
  update public.webhook_events
  set status = 'failed', last_error = 'Gave up after 5 attempts', locked_at = null
  where status = 'queued' and attempts >= 5
    and (locked_at is null or locked_at < now() - p_lock_timeout);

  return query
  update public.webhook_events e
  set locked_at = now(), attempts = e.attempts + 1
  where e.id in (
    select q.id
    from public.webhook_events q
    join public.instagram_accounts a on a.id = q.instagram_account_id and a.is_active
    where q.status = 'queued'
      and q.next_attempt_at <= now()
      and (q.locked_at is null or q.locked_at < now() - p_lock_timeout)
      and exists (
        select 1 from public.settings g
        where g.key = 'automations.enabled' and g.value = 'true'::jsonb
      )
    order by q.received_at
    limit least(greatest(p_limit, 1), 100)
    for update of q skip locked
  )
  returning e.*;
end;
$$;

-- With p_retry_at the event stays queued. False when the claim is no longer
-- valid: another worker took over, or the event was cancelled.
create function public.finish_webhook_event(
  p_id uuid,
  p_attempt integer,
  p_status text,
  p_error text default null,
  p_retry_at timestamptz default null
)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  update public.webhook_events
  set status = case when p_retry_at is null then p_status else 'queued' end,
      next_attempt_at = p_retry_at,
      locked_at = null,
      last_error = left(p_error, 2000),
      processed_at = case when p_retry_at is null and p_status = 'processed' then now() end
  where id = p_id and status = 'queued' and attempts = p_attempt and locked_at is not null;
  return found;
end;
$$;

-- Applies webhooks.retention_days (30 by default). Returns the number deleted.
create function public.purge_webhook_events()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_days integer := 30;
  v_deleted integer;
begin
  select (value #>> '{}')::integer into v_days
  from public.settings where key = 'webhooks.retention_days';
  delete from public.webhook_events
  where last_delivered_at < now() - make_interval(days => greatest(coalesce(v_days, 30), 2));
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

do $$
declare
  fn regprocedure;
begin
  foreach fn in array array[
    'public.accept_webhook_events(jsonb)',
    'public.claim_webhook_events(integer, interval)',
    'public.finish_webhook_event(uuid, integer, text, text, timestamptz)',
    'public.purge_webhook_events()'
  ]::regprocedure[]
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;

-- Switching automations off (also on disconnect) cancels waiting events, so
-- switching them on again never answers an old backlog.
create function private.cancel_queued_webhook_events()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.webhook_events
  set status = 'ignored', last_error = 'Automations were switched off first',
      next_attempt_at = null, locked_at = null
  where status = 'queued';
  return null;
end;
$$;
revoke all on function private.cancel_queued_webhook_events() from public, anon, authenticated;

create trigger cancel_queued_webhook_events
  after update of value on public.settings
  for each row
  when (new.key = 'automations.enabled' and new.value = 'false'::jsonb and old.value <> new.value)
  execute function private.cancel_queued_webhook_events();
