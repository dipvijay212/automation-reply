-- =============================================================================
-- Comment processing
--
-- Every comment is queued while automations are on, and the worker records why
-- one gets no reply. Queueing a reply and closing its event is one transaction,
-- and the database allows one private reply per comment.
-- =============================================================================
alter table public.webhook_events
  add column reason_code text,
  add constraint webhook_events_reason_code_format check (reason_code ~ '^[a-z_]{1,60}$');
comment on column public.webhook_events.reason_code is 'Outcome for code and filters, e.g. no_keyword_match or reply_sent. last_error has the same in words.';

alter table public.message_queue
  add column reason_code text,
  add column expires_at timestamptz,
  add column public_reply_text text,
  add constraint message_queue_reason_code_format check (reason_code ~ '^[a-z_]{1,60}$'),
  add constraint message_queue_public_reply_length check (
    public_reply_text is null
    or (message_type = 'private_reply' and char_length(public_reply_text) between 1 and 2200)
  );
comment on column public.message_queue.expires_at is 'Never sent after this. For private replies: 7 days after the comment.';
comment on column public.message_queue.public_reply_text is 'Comment reply to queue once Meta has accepted this private reply.';

-- Holds whatever idempotency key a caller makes up.
create unique index message_queue_one_reply_per_comment
  on public.message_queue (message_type, recipient_id)
  where message_type in ('private_reply', 'comment_reply');

-- Resetting a job to 'queued' could send it twice. Admins can still delete.
drop policy "Admins update message queue" on public.message_queue;
revoke update on table public.message_queue from authenticated;

-- -----------------------------------------------------------------------------
-- Accepting: which post and automation is the worker's question now
-- -----------------------------------------------------------------------------
-- p_events items:
--   {field, account_id, ig_entry_id, dedupe_key, payload, occurred_at, ignored, reason_code, deleted}
create or replace function public.accept_webhook_events(p_events jsonb)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_on boolean;
begin
  -- The share lock makes a switch-off wait, so it also cancels these events.
  select value = 'true'::jsonb into v_on
  from public.settings where key = 'automations.enabled' for share;

  insert into public.webhook_events as e
    (object_type, field, instagram_account_id, ig_entry_id, dedupe_key, payload, signature_valid,
     status, reason_code, last_error, occurred_at, next_attempt_at)
  select
    'instagram', s.field, s.account_id, s.ig_entry_id, s.dedupe_key, s.payload, true,
    s.status,
    case when s.status = 'ignored' then s.reason_code
         when s.status = 'received' and s.field = 'comments' then 'automations_off' end,
    case when s.status = 'ignored' then s.ignored
         when s.status = 'received' and s.field = 'comments' then 'Automations are switched off' end,
    s.occurred_at, case when s.status = 'queued' then now() end
  from (
    select i.*,
      case
        when i.ignored is not null then 'ignored'
        when i.field = 'comments' and coalesce(v_on, false) then 'queued'
        else 'received'
      end as status
    from (
      -- One statement can't touch a row twice: merge repeats within a delivery.
      select distinct on (d.dedupe_key) d.*
      from jsonb_to_recordset(p_events) as d(
        field text, account_id uuid, ig_entry_id text, dedupe_key text, payload jsonb,
        occurred_at timestamptz, ignored text, reason_code text, deleted boolean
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
      last_error = d.ignored, reason_code = d.reason_code, next_attempt_at = null, locked_at = null
  from jsonb_to_recordset(p_events) as d(
    dedupe_key text, payload jsonb, ignored text, reason_code text, deleted boolean
  )
  where d.deleted and e.dedupe_key = d.dedupe_key;
end;
$$;

-- -----------------------------------------------------------------------------
-- Worker functions
-- -----------------------------------------------------------------------------
create function private.comment_has_reply(p_comment_id text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.message_queue q
    where q.message_type = 'private_reply' and q.recipient_id = p_comment_id
  ) or exists (
    -- 'failed' means that Meta refused the test reply, so nothing was sent.
    select 1 from public.instagram_test_replies t
    where t.comment_id = p_comment_id and t.status <> 'failed'
  );
$$;
revoke all on function private.comment_has_reply(text) from public, anon, authenticated;
grant execute on function private.comment_has_reply(text) to service_role;

-- Everything decideComment() needs, from one snapshot.
create function public.load_comment_context(
  p_account_id uuid,
  p_media_ids text[],
  p_comment_id text
)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with reel as (
    select r.id from public.instagram_reels r
    where r.instagram_account_id = p_account_id and r.ig_media_id = any (p_media_ids)
    -- The post itself before the original of an ad.
    order by array_position(p_media_ids, r.ig_media_id)
    limit 1
  )
  select jsonb_build_object(
    'account', (
      select jsonb_build_object(
        'ig_user_id', a.ig_user_id, 'username', a.username, 'is_active', a.is_active,
        'health', a.health, 'token_expires_at', a.token_expires_at)
      from public.instagram_accounts a where a.id = p_account_id
    ),
    'reel', (select jsonb_build_object('id', reel.id) from reel),
    'automations', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', x.id, 'reel_id', x.reel_id, 'is_enabled', x.is_enabled,
        'trigger_keywords', x.trigger_keywords, 'match_mode', x.match_mode,
        'public_reply_template', x.public_reply_template,
        'private_reply_template', x.private_reply_template,
        'product', (
          select jsonb_build_object(
            'name', p.name, 'product_code', p.product_code, 'display_price', p.display_price,
            'currency', p.currency, 'is_active', p.is_active, 'archived_at', p.archived_at)
          from public.products p where p.id = x.product_id
        ),
        'link', (
          select jsonb_build_object(
            'retailer', l.retailer, 'affiliate_url', l.affiliate_url, 'is_active', l.is_active,
            'verification_status', l.verification_status, 'allowed_channels', l.allowed_channels)
          from public.affiliate_links l where l.id = x.affiliate_link_id
        )
      ) order by x.reel_id is null, x.created_at, x.id), '[]'::jsonb)
      from public.automations x
      where x.archived_at is null and x.trigger_type = 'comment'
        and (x.reel_id is null or x.reel_id = (select reel.id from reel))
    ),
    'already_replied', private.comment_has_reply(p_comment_id)
  );
$$;

-- Queues the private reply and closes the event together.
--   queued     done
--   duplicate  the comment already has one; the event is ignored
--   lost       another worker took the event over, or it was cancelled
create function public.queue_private_reply(
  p_event_id uuid,
  p_attempt integer,
  p_automation_id uuid,
  p_message_text text,
  p_public_reply_text text,
  p_expires_at timestamptz
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_event public.webhook_events;
  v_comment_id text;
  v_queue_id uuid;
  v_max integer;
begin
  select * into v_event from public.webhook_events
  where id = p_event_id and status = 'queued' and attempts = p_attempt and locked_at is not null
  for update;
  if not found then
    return 'lost';
  end if;
  v_comment_id := v_event.payload #>> '{value,id}';

  if not private.comment_has_reply(v_comment_id) then
    select (value #>> '{}')::integer into v_max
    from public.settings where key = 'messages.max_attempts';
    insert into public.message_queue
      (instagram_account_id, automation_id, webhook_event_id, message_type, recipient_id,
       message_text, public_reply_text, idempotency_key, max_attempts, expires_at)
    values
      (v_event.instagram_account_id, p_automation_id, v_event.id, 'private_reply', v_comment_id,
       p_message_text, p_public_reply_text, 'private_reply:' || v_comment_id,
       least(greatest(coalesce(v_max, 3), 1), 10), p_expires_at)
    on conflict do nothing
    returning id into v_queue_id;
  end if;

  update public.webhook_events
  set status = case when v_queue_id is null then 'ignored' else 'processed' end,
      reason_code = case when v_queue_id is null then 'already_replied' else 'reply_queued' end,
      last_error = case when v_queue_id is null
        then 'This comment already has a private reply' else 'Private reply is waiting to be sent' end,
      processed_at = case when v_queue_id is not null then now() end,
      next_attempt_at = null, locked_at = null
  where id = v_event.id;
  return case when v_queue_id is null then 'duplicate' else 'queued' end;
end;
$$;

-- False when this claim is no longer valid.
create function public.ignore_webhook_event(
  p_id uuid,
  p_attempt integer,
  p_reason_code text,
  p_reason text
)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  update public.webhook_events
  set status = 'ignored', reason_code = p_reason_code, last_error = left(p_reason, 2000),
      next_attempt_at = null, locked_at = null
  where id = p_id and status = 'queued' and attempts = p_attempt and locked_at is not null;
  return found;
end;
$$;

do $$
declare
  fn regprocedure;
begin
  foreach fn in array array[
    'public.load_comment_context(uuid, text[], text)',
    'public.queue_private_reply(uuid, integer, uuid, text, text, timestamptz)',
    'public.ignore_webhook_event(uuid, integer, text, text)'
  ]::regprocedure[]
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;

-- Switching automations off now also cancels replies that weren't sent yet.
create or replace function private.cancel_queued_webhook_events()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.webhook_events
  set status = 'ignored', reason_code = 'automations_off',
      last_error = 'Automations were switched off first', next_attempt_at = null, locked_at = null
  where status = 'queued';

  update public.webhook_events e
  set reason_code = 'automations_off',
      last_error = 'Automations were switched off before the reply was sent'
  from public.message_queue q
  where q.webhook_event_id = e.id and q.status = 'queued' and q.message_type = 'private_reply';
  update public.message_queue
  set status = 'cancelled', reason_code = 'automations_off',
      last_error = 'Automations were switched off first'
  where status = 'queued';
  return null;
end;
$$;
