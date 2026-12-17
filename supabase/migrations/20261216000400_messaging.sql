-- =============================================================================
-- Messaging pipeline: webhook_events -> message_queue -> message_logs
--
-- These tables contain customer data (Instagram usernames, IDs, comment and
-- message text). Admins can read and delete (for data-deletion requests);
-- writes come from server code / Edge Functions using the service role.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- webhook_events: raw, signature-verified deliveries from Meta
-- -----------------------------------------------------------------------------
create table public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  source text not null default 'instagram',
  object_type text,
  field text,
  instagram_account_id uuid references public.instagram_accounts (id) on delete set null,
  ig_entry_id text,
  dedupe_key text,
  payload jsonb not null,
  signature_valid boolean not null,
  status text not null default 'received',
  attempts integer not null default 0,
  last_error text,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  updated_at timestamptz not null default now(),

  constraint webhook_events_dedupe_key_key unique (dedupe_key),
  constraint webhook_events_source_valid check (source in ('instagram')),
  constraint webhook_events_status_valid check (
    status in ('received', 'processing', 'processed', 'ignored', 'failed')
  ),
  constraint webhook_events_attempts_nonnegative check (attempts >= 0),
  constraint webhook_events_last_error_length check (last_error is null or char_length(last_error) <= 2000),
  constraint webhook_events_dedupe_key_length check (dedupe_key is null or char_length(dedupe_key) <= 200)
);

comment on table public.webhook_events is 'Webhook deliveries from Meta. Contains customer data: admin read/delete only; apply a retention policy.';
comment on column public.webhook_events.dedupe_key is 'Idempotency key derived from the event (e.g. comment:<id>) so retries are not processed twice.';

create trigger set_updated_at
  before update on public.webhook_events
  for each row execute function public.set_updated_at();

create index webhook_events_pending_idx
  on public.webhook_events (received_at)
  where status in ('received', 'failed');
create index webhook_events_received_at_idx on public.webhook_events (received_at desc);
create index webhook_events_account_idx on public.webhook_events (instagram_account_id);

-- -----------------------------------------------------------------------------
-- message_queue: outgoing replies waiting to be sent
-- -----------------------------------------------------------------------------
create table public.message_queue (
  id uuid primary key default gen_random_uuid(),
  instagram_account_id uuid not null references public.instagram_accounts (id) on delete cascade,
  automation_id uuid references public.automations (id) on delete set null,
  webhook_event_id uuid references public.webhook_events (id) on delete set null,
  message_type text not null,
  recipient_id text not null,
  message_text text not null,
  idempotency_key text not null,
  status text not null default 'queued',
  attempts integer not null default 0,
  max_attempts integer not null default 3,
  scheduled_at timestamptz not null default now(),
  locked_at timestamptz,
  sent_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint message_queue_idempotency_key_key unique (idempotency_key),
  constraint message_queue_message_type_valid check (
    message_type in ('comment_reply', 'private_reply', 'direct_message')
  ),
  constraint message_queue_recipient_id_length check (char_length(recipient_id) between 1 and 128),
  constraint message_queue_message_text_length check (char_length(message_text) between 1 and 2200),
  constraint message_queue_idempotency_key_length check (char_length(idempotency_key) between 1 and 200),
  constraint message_queue_status_valid check (
    status in ('queued', 'processing', 'sent', 'failed', 'cancelled')
  ),
  constraint message_queue_attempts_range check (attempts >= 0 and attempts <= max_attempts),
  constraint message_queue_max_attempts_range check (max_attempts between 1 and 10),
  constraint message_queue_last_error_length check (last_error is null or char_length(last_error) <= 2000)
);

comment on table public.message_queue is 'Outgoing Instagram replies. Processed by a scheduled Edge Function via claim_message_queue_batch().';
comment on column public.message_queue.recipient_id is 'Comment ID for comment/private replies, Instagram-scoped user ID for DMs.';
comment on column public.message_queue.idempotency_key is 'Prevents sending the same reply twice, e.g. private_reply:<comment_id>.';

create trigger set_updated_at
  before update on public.message_queue
  for each row execute function public.set_updated_at();

create index message_queue_ready_idx on public.message_queue (scheduled_at) where status = 'queued';
create index message_queue_stale_idx on public.message_queue (locked_at) where status = 'processing';
create index message_queue_account_idx on public.message_queue (instagram_account_id);
create index message_queue_automation_idx on public.message_queue (automation_id);
create index message_queue_webhook_event_idx on public.message_queue (webhook_event_id);

-- Atomically claims due jobs for one worker run (FOR UPDATE SKIP LOCKED lets
-- overlapping runs proceed without double-sending). Also reclaims jobs stuck
-- in 'processing' longer than p_lock_timeout. Service role only.
create or replace function public.claim_message_queue_batch(
  p_limit integer default 10,
  p_lock_timeout interval default interval '5 minutes'
)
returns setof public.message_queue
language sql
set search_path = ''
as $$
  update public.message_queue q
  set status = 'processing',
      locked_at = now(),
      attempts = q.attempts + 1
  where q.id in (
    select c.id
    from public.message_queue c
    where c.attempts < c.max_attempts
      and (
        (c.status = 'queued' and c.scheduled_at <= now())
        or (c.status = 'processing' and c.locked_at < now() - p_lock_timeout)
      )
    order by c.scheduled_at
    limit least(greatest(coalesce(p_limit, 10), 1), 100)
    for update skip locked
  )
  returning q.*;
$$;

comment on function public.claim_message_queue_batch(integer, interval) is 'Worker-only: marks up to p_limit due jobs as processing and returns them.';

revoke all on function public.claim_message_queue_batch(integer, interval) from public, anon, authenticated;
grant execute on function public.claim_message_queue_batch(integer, interval) to service_role;

-- -----------------------------------------------------------------------------
-- message_logs: append-only history of messages received and sent
-- -----------------------------------------------------------------------------
create table public.message_logs (
  id uuid primary key default gen_random_uuid(),
  instagram_account_id uuid references public.instagram_accounts (id) on delete set null,
  automation_id uuid references public.automations (id) on delete set null,
  message_queue_id uuid references public.message_queue (id) on delete set null,
  direction text not null,
  message_type text not null,
  counterpart_id text,
  counterpart_username text,
  ig_object_id text,
  message_text text,
  status text not null,
  error_code text,
  error_message text,
  created_at timestamptz not null default now(),

  constraint message_logs_direction_valid check (direction in ('inbound', 'outbound')),
  constraint message_logs_message_type_valid check (
    message_type in ('comment', 'comment_reply', 'private_reply', 'direct_message')
  ),
  constraint message_logs_status_valid check (status in ('received', 'sent', 'failed', 'skipped')),
  constraint message_logs_direction_status check (
    (direction = 'inbound' and status in ('received', 'skipped'))
    or (direction = 'outbound' and status in ('sent', 'failed', 'skipped'))
  ),
  constraint message_logs_message_text_length check (message_text is null or char_length(message_text) <= 4000),
  constraint message_logs_counterpart_username_length check (
    counterpart_username is null or char_length(counterpart_username) <= 30
  ),
  constraint message_logs_error_message_length check (error_message is null or char_length(error_message) <= 2000)
);

comment on table public.message_logs is 'Append-only log of Instagram messages. Contains customer data: admin read/delete only.';

create index message_logs_created_at_idx on public.message_logs (created_at desc);
create index message_logs_automation_idx on public.message_logs (automation_id, created_at desc);
create index message_logs_counterpart_idx on public.message_logs (counterpart_id);
create index message_logs_account_idx on public.message_logs (instagram_account_id);
create index message_logs_queue_idx on public.message_logs (message_queue_id);

-- -----------------------------------------------------------------------------
-- Privileges and RLS
-- -----------------------------------------------------------------------------
alter table public.webhook_events enable row level security;
alter table public.message_queue enable row level security;
alter table public.message_logs enable row level security;

revoke all on table public.webhook_events, public.message_queue, public.message_logs
  from anon, authenticated;
grant all on table public.webhook_events, public.message_queue, public.message_logs to service_role;

-- Admins: read and delete events/logs (privacy requests); manage the queue
-- (cancel or retry a reply). Inserts come from the service role.
grant select, delete on table public.webhook_events, public.message_logs to authenticated;
grant select, update, delete on table public.message_queue to authenticated;

create policy "Admins read webhook events"
  on public.webhook_events for select to authenticated
  using ((select private.is_admin()));
create policy "Admins delete webhook events"
  on public.webhook_events for delete to authenticated
  using ((select private.is_admin()));

create policy "Admins read message queue"
  on public.message_queue for select to authenticated
  using ((select private.is_admin()));
create policy "Admins update message queue"
  on public.message_queue for update to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));
create policy "Admins delete message queue"
  on public.message_queue for delete to authenticated
  using ((select private.is_admin()));

create policy "Admins read message logs"
  on public.message_logs for select to authenticated
  using ((select private.is_admin()));
create policy "Admins delete message logs"
  on public.message_logs for delete to authenticated
  using ((select private.is_admin()));
