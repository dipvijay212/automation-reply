-- =============================================================================
-- Dashboard, analytics and commission records
--
-- * Reports read webhook_events and message_queue directly. Those rows hold
--   customer data and are purged (30 and 90 days), so a delete first adds them
--   to analytics_counts: hourly numbers without any personal data.
-- * Reporting boundaries are Asia/Kolkata. Timestamps stay timestamptz (UTC).
-- * "accepted" means that Meta returned a message ID. It says nothing about
--   delivery or reading, and no report may call it that.
-- * Shop clicks are counted per product and hour, only while the admin has
--   switched that on (`analytics.clicks_enabled`, off by default). There is no
--   row per visitor. This replaces click_analytics, which nothing ever wrote to
--   and which had room for referrers, countries and visitor hashes.
-- * Commissions are only what the admin enters or imports.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Time
-- -----------------------------------------------------------------------------
-- Start of an IST day. Both ends of a report: [start(from), start(to + 1)).
create function private.ist_day_start(p_day date)
returns timestamptz
language sql
immutable
set search_path = ''
as $$ select p_day::timestamp at time zone 'Asia/Kolkata' $$;

-- IST is UTC+5:30, so IST hours start at half past in UTC.
create function private.ist_hour(p_at timestamptz)
returns timestamptz
language sql
stable
set search_path = ''
as $$ select date_trunc('hour', p_at, 'Asia/Kolkata') $$;

-- -----------------------------------------------------------------------------
-- Did a comment match an automation? Later outcomes overwrite reason_code (a
-- queued reply can be cancelled because automations were switched off), so the
-- match is remembered.
-- -----------------------------------------------------------------------------
create function private.is_match_reason(p_reason_code text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  -- Same codes as IGNORE_REASONS in _shared/automation/decide.ts up to the
  -- keyword check. Everything after that check means that a keyword matched.
  select p_reason_code is not null and p_reason_code not in (
    'invalid_connection', 'wrong_account', 'invalid_event', 'own_comment', 'unknown_reel',
    'no_automation', 'automation_inactive', 'no_keyword_match', 'automations_off', 'deleted'
  );
$$;

alter table public.webhook_events add column matched boolean not null default false;
comment on column public.webhook_events.matched is 'The comment matched an automation keyword, whatever happened to the reply.';

update public.webhook_events e set matched = true
where e.field = 'comments' and (
  private.is_match_reason(e.reason_code)
  or exists (select 1 from public.message_queue q where q.webhook_event_id = e.id)
);

create function private.remember_match()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.matched := new.field = 'comments'
    and (new.matched or private.is_match_reason(new.reason_code));
  return new;
end;
$$;
create trigger remember_match
  before insert or update of reason_code on public.webhook_events
  for each row execute function private.remember_match();

-- -----------------------------------------------------------------------------
-- What one row counts as. Used for live rows and when they are deleted.
-- -----------------------------------------------------------------------------
create function private.comment_metrics(p_field text, p_reason_code text, p_matched boolean)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case
    -- Not a customer's comment on this account.
    when p_field is distinct from 'comments'
      or (not p_matched and p_reason_code in ('wrong_account', 'own_comment', 'invalid_event'))
      then '{}'::text[]
    when p_matched and p_reason_code in ('reply_sent', 'confirmed_sent')
      then array['comment_received', 'comment_matched', 'comment_replied']
    when p_matched then array['comment_received', 'comment_matched']
    else array['comment_received']
  end;
$$;

create function private.reply_metric(p_message_type text, p_status text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_message_type = 'private_reply' then case p_status
    when 'accepted' then 'reply_accepted'
    when 'failed' then 'reply_failed'
    when 'uncertain' then 'reply_uncertain'
  end end;
$$;

-- -----------------------------------------------------------------------------
-- analytics_counts
-- -----------------------------------------------------------------------------
create table public.analytics_counts (
  hour timestamptz not null,
  metric text not null,
  -- A reel for comment_*, a product for the rest. No foreign key: the totals
  -- stay right after the reel or product is gone.
  subject_id uuid,
  n bigint not null,
  constraint analytics_counts_key unique nulls not distinct (hour, metric, subject_id),
  constraint analytics_counts_n_positive check (n > 0),
  constraint analytics_counts_metric_valid check (metric in (
    'comment_received', 'comment_matched', 'comment_replied',
    'reply_accepted', 'reply_failed', 'reply_uncertain',
    -- product_click: on a product's own page, at most one per view.
    -- list_click: on the product list.
    'product_view', 'product_click', 'list_click'
  ))
);
comment on table public.analytics_counts is 'Numbers per IST hour without personal data: shop clicks, and comments and replies whose rows were purged.';
create index analytics_counts_product_clicks_idx on public.analytics_counts (subject_id)
  where metric in ('product_click', 'list_click');

alter table public.analytics_counts enable row level security;
revoke all on table public.analytics_counts from anon, authenticated;
grant select on table public.analytics_counts to authenticated;
grant all on table public.analytics_counts to service_role;
create policy "Admins read analytics counts"
  on public.analytics_counts for select to authenticated
  using ((select private.is_admin()));

-- Deleted rows keep counting. SECURITY DEFINER: admins may delete events, but
-- nobody may write counts directly.
create function private.keep_event_counts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.analytics_counts as c (hour, metric, subject_id, n)
  select private.ist_hour(d.received_at), m.metric, coalesce(original.id, media.id), count(*)
  from deleted_rows d
  cross join lateral unnest(private.comment_metrics(d.field, d.reason_code, d.matched)) as m(metric)
  left join public.instagram_reels original
    on original.ig_media_id = d.payload #>> '{value,media,original_media_id}'
  left join public.instagram_reels media on media.ig_media_id = d.payload #>> '{value,media,id}'
  group by 1, 2, 3
  order by 1, 2, 3
  on conflict (hour, metric, subject_id) do update set n = c.n + excluded.n;
  return null;
end;
$$;
create trigger keep_event_counts
  after delete on public.webhook_events
  referencing old table as deleted_rows
  for each statement execute function private.keep_event_counts();

create function private.keep_reply_counts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.analytics_counts as c (hour, metric, subject_id, n)
  select private.ist_hour(d.completed_at), private.reply_metric(d.message_type, d.status),
    d.product_id, count(*)
  from deleted_rows d
  where private.reply_metric(d.message_type, d.status) is not null and d.completed_at is not null
  group by 1, 2, 3
  order by 1, 2, 3
  on conflict (hour, metric, subject_id) do update set n = c.n + excluded.n;
  return null;
end;
$$;
create trigger keep_reply_counts
  after delete on public.message_queue
  referencing old table as deleted_rows
  for each statement execute function private.keep_reply_counts();

create index message_queue_reply_completed_idx on public.message_queue (completed_at)
  where message_type = 'private_reply';

-- -----------------------------------------------------------------------------
-- click_analytics becomes counts
-- -----------------------------------------------------------------------------
insert into public.analytics_counts (hour, metric, subject_id, n)
select private.ist_hour(clicked_at), 'list_click', product_id, count(*)
from public.click_analytics where not is_bot
group by 1, 3;

create or replace function public.delete_product(p_id uuid)
returns text[]
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_archived timestamptz;
  v_paths text[];
begin
  select archived_at into v_archived from public.products where id = p_id for update;
  if not found then
    raise exception 'product not found' using errcode = 'no_data_found';
  end if;
  if v_archived is null then
    raise exception 'archive the product before deleting it' using errcode = 'DK001';
  end if;
  if exists (select 1 from public.automations a where a.product_id = p_id) then
    raise exception 'automations use this product' using errcode = 'DK002';
  end if;
  if exists (
    select 1 from public.analytics_counts c
    where c.subject_id = p_id and c.metric in ('product_click', 'list_click')
  ) then
    raise exception 'this product has click history' using errcode = 'DK003';
  end if;

  select coalesce(array_agg(i.storage_path), '{}') into v_paths
    from public.product_images i where i.product_id = p_id;

  delete from public.products where id = p_id;
  return v_paths;
end;
$$;

drop table public.click_analytics;
-- It was the retention period of that table. Counts aren't personal data.
delete from public.settings where key = 'analytics.retention_days';

-- -----------------------------------------------------------------------------
-- Counting shop clicks
-- -----------------------------------------------------------------------------
insert into public.settings (key, value, description) values
  ('analytics.clicks_enabled', 'false'::jsonb, 'Counts views and shopping clicks on the public page. Only if the affiliate programs permit it.')
on conflict (key) do nothing;

create function private.guard_click_setting()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.value not in ('true'::jsonb, 'false'::jsonb) then
    raise exception 'analytics.clicks_enabled must be true or false' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger guard_click_setting
  before insert or update on public.settings
  for each row when (new.key = 'analytics.clicks_enabled')
  execute function private.guard_click_setting();

create function private.clicks_enabled()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.public_page_enabled() and exists (
    select 1 from public.settings where key = 'analytics.clicks_enabled' and value = 'true'::jsonb
  );
$$;

-- The pages load the counting script, and the privacy policy describes it,
-- exactly while counting is on.
drop function public.get_public_page();
create function public.get_public_page()
returns table (enabled boolean, contact_email text, clicks_enabled boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select
    private.public_page_enabled(),
    (select nullif(value #>> '{}', '') from public.settings where key = 'public_page.contact_email'),
    private.clicks_enabled();
$$;
comment on function public.get_public_page() is
  'Whether the public product page is on, its contact address (shown on the legal pages too), and whether clicks are counted.';
revoke all on function public.get_public_page() from public;
grant execute on function public.get_public_page() to anon, authenticated, service_role;

-- Adds one to a counter: all that is kept of a click. False when it doesn't
-- count: switched off, unknown product, or nothing to click on.
create function public.record_shop_event(p_code text, p_event text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product_id uuid;
begin
  if p_event is null or p_event not in ('product_view', 'product_click', 'list_click') then
    raise exception 'unknown event' using errcode = '22023';
  end if;
  if not private.clicks_enabled() then
    return false;
  end if;
  select p.id into v_product_id from public.products p
  where p.product_code = p_code and p.is_public and exists (
    select 1 from public.affiliate_links l
    where l.product_id = p.id and private.affiliate_link_allowed(l.id, 'public_page')
  );
  if not found then
    return false;
  end if;
  insert into public.analytics_counts as c (hour, metric, subject_id, n)
  values (private.ist_hour(now()), p_event, v_product_id, 1)
  on conflict (hour, metric, subject_id) do update set n = c.n + 1;
  return true;
end;
$$;

-- -----------------------------------------------------------------------------
-- Reports. SECURITY INVOKER: RLS gives everyone but admins nothing.
-- -----------------------------------------------------------------------------
create function private.analytics_facts(p_from date, p_to date)
returns table (hour timestamptz, metric text, subject_id uuid, n bigint)
language sql
stable
set search_path = ''
as $$
  select private.ist_hour(e.received_at), m.metric, coalesce(original.id, media.id), count(*)
  from public.webhook_events e
  cross join lateral unnest(private.comment_metrics(e.field, e.reason_code, e.matched)) as m(metric)
  left join public.instagram_reels original
    on original.ig_media_id = e.payload #>> '{value,media,original_media_id}'
  left join public.instagram_reels media on media.ig_media_id = e.payload #>> '{value,media,id}'
  where e.received_at >= private.ist_day_start(p_from)
    and e.received_at < private.ist_day_start(p_to + 1)
  group by 1, 2, 3
  union all
  select private.ist_hour(q.completed_at), private.reply_metric(q.message_type, q.status),
    q.product_id, count(*)
  from public.message_queue q
  where q.message_type = 'private_reply' and q.status in ('accepted', 'failed', 'uncertain')
    and q.completed_at >= private.ist_day_start(p_from)
    and q.completed_at < private.ist_day_start(p_to + 1)
  group by 1, 2, 3
  union all
  select c.hour, c.metric, c.subject_id, c.n
  from public.analytics_counts c
  where c.hour >= private.ist_day_start(p_from) and c.hour < private.ist_day_start(p_to + 1);
$$;

-- The state right now, independent of any date range.
create function public.analytics_snapshot()
returns table (
  products bigint,
  archived_products bigint,
  published_products bigint,
  instagram_accounts bigint,
  reels bigint,
  active_automations bigint,
  automations_on boolean,
  pending_messages bigint,
  uncertain_messages bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  select p.*, a.*, r.*, x.*,
    exists (select 1 from public.settings where key = 'automations.enabled' and value = 'true'::jsonb),
    q.*
  from
    (select count(*) filter (where archived_at is null), count(*) filter (where archived_at is not null),
       count(*) filter (where is_public) from public.products) p,
    (select count(*) from public.instagram_accounts where is_active) a,
    (select count(*) from public.instagram_reels
      where media_product_type = 'REELS' and missing_since is null) r,
    (select count(*) from public.automations where is_enabled and archived_at is null) x,
    (select count(*) filter (where status in ('pending', 'processing')),
       count(*) filter (where status = 'uncertain')
     from public.message_queue where status in ('pending', 'processing', 'uncertain')) q;
$$;

-- One row per hour for a single day, else one per day. Includes empty ones.
create function public.analytics_series(p_from date, p_to date)
returns table (
  bucket timestamptz,
  comments_received bigint,
  comments_matched bigint,
  replies_accepted bigint,
  replies_failed bigint,
  replies_uncertain bigint,
  product_views bigint,
  product_page_clicks bigint,
  clicks bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with unit as (select case when p_from = p_to then 'hour' else 'day' end as name),
  facts as (
    select date_trunc(unit.name, f.hour, 'Asia/Kolkata') as bucket, f.metric, sum(f.n) as n
    from private.analytics_facts(p_from, p_to) f cross join unit
    group by 1, 2
  )
  select s.bucket,
    coalesce(sum(f.n) filter (where f.metric = 'comment_received'), 0)::bigint,
    coalesce(sum(f.n) filter (where f.metric = 'comment_matched'), 0)::bigint,
    coalesce(sum(f.n) filter (where f.metric = 'reply_accepted'), 0)::bigint,
    coalesce(sum(f.n) filter (where f.metric = 'reply_failed'), 0)::bigint,
    coalesce(sum(f.n) filter (where f.metric = 'reply_uncertain'), 0)::bigint,
    coalesce(sum(f.n) filter (where f.metric = 'product_view'), 0)::bigint,
    coalesce(sum(f.n) filter (where f.metric = 'product_click'), 0)::bigint,
    coalesce(sum(f.n) filter (where f.metric in ('product_click', 'list_click')), 0)::bigint
  from unit
  cross join lateral generate_series(
    private.ist_day_start(p_from),
    private.ist_day_start(p_to + 1) - interval '1 hour',
    ('1 ' || unit.name)::interval
  ) as s(bucket)
  left join facts f on f.bucket = s.bucket
  group by s.bucket
  order by s.bucket;
$$;

create function public.analytics_top_reels(
  p_from date,
  p_to date,
  p_limit integer default 10,
  p_offset integer default 0
)
returns table (
  reel_id uuid,
  caption text,
  permalink text,
  published_at timestamptz,
  comments_received bigint,
  comments_matched bigint,
  comments_replied bigint,
  total_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with totals as (
    select f.subject_id,
      coalesce(sum(f.n) filter (where f.metric = 'comment_received'), 0)::bigint as received,
      coalesce(sum(f.n) filter (where f.metric = 'comment_matched'), 0)::bigint as matched,
      coalesce(sum(f.n) filter (where f.metric = 'comment_replied'), 0)::bigint as replied
    from private.analytics_facts(p_from, p_to) f
    where f.metric in ('comment_received', 'comment_matched', 'comment_replied')
      and f.subject_id is not null
    group by 1
  )
  select r.id, r.caption, r.permalink, r.published_at, x.received, x.matched, x.replied,
    count(*) over ()
  from totals x join public.instagram_reels r on r.id = x.subject_id
  order by x.matched desc, x.received desc, r.published_at desc nulls last, r.id
  limit least(greatest(coalesce(p_limit, 10), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

create function public.analytics_top_products(
  p_from date,
  p_to date,
  p_sort text default 'replies',
  p_limit integer default 10,
  p_offset integer default 0
)
returns table (
  product_id uuid,
  product_code text,
  name text,
  replies_accepted bigint,
  replies_failed bigint,
  product_views bigint,
  product_page_clicks bigint,
  clicks bigint,
  total_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with totals as (
    select f.subject_id,
      coalesce(sum(f.n) filter (where f.metric = 'reply_accepted'), 0)::bigint as accepted,
      coalesce(sum(f.n) filter (where f.metric = 'reply_failed'), 0)::bigint as failed,
      coalesce(sum(f.n) filter (where f.metric = 'product_view'), 0)::bigint as views,
      coalesce(sum(f.n) filter (where f.metric = 'product_click'), 0)::bigint as page_clicks,
      coalesce(sum(f.n) filter (where f.metric in ('product_click', 'list_click')), 0)::bigint as clicks
    from private.analytics_facts(p_from, p_to) f
    where f.metric in ('reply_accepted', 'reply_failed', 'product_view', 'product_click', 'list_click')
      and f.subject_id is not null
    group by 1
  )
  select p.id, p.product_code, p.name, x.accepted, x.failed, x.views, x.page_clicks, x.clicks,
    count(*) over ()
  from totals x join public.products p on p.id = x.subject_id
  order by
    case when p_sort = 'clicks' then x.clicks else x.accepted end desc,
    case when p_sort = 'clicks' then x.accepted else x.clicks end desc,
    p.product_code
  limit least(greatest(coalesce(p_limit, 10), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

-- All recorded clicks of one product, for its admin page.
create function public.product_click_count(p_product_id uuid)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(n), 0)::bigint from public.analytics_counts
  where subject_id = p_product_id and metric in ('product_click', 'list_click');
$$;

-- -----------------------------------------------------------------------------
-- Commissions: typed in or imported from the programs' own reports.
-- -----------------------------------------------------------------------------
create table public.affiliate_earnings (
  id uuid primary key default gen_random_uuid(),
  earned_on date not null,
  affiliate_network text not null,
  status text not null,
  amount numeric(12, 2) not null,
  currency text not null default 'INR',
  reference text,
  note text,
  source text not null default 'manual',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- One entry per reference, so importing a newer report updates its status.
  constraint affiliate_earnings_reference_key unique (affiliate_network, reference),
  constraint affiliate_earnings_network_format check (affiliate_network ~ '^[a-z0-9][a-z0-9_]{1,39}$'),
  constraint affiliate_earnings_status_valid check (status in ('estimated', 'pending', 'confirmed', 'paid')),
  -- Negative: a program took a commission back.
  constraint affiliate_earnings_amount_nonzero check (amount <> 0),
  constraint affiliate_earnings_currency_valid check (currency = 'INR'),
  constraint affiliate_earnings_date_range check (earned_on between '2000-01-01' and '2100-01-01'),
  constraint affiliate_earnings_reference_length check (char_length(reference) between 1 and 100),
  constraint affiliate_earnings_note_length check (char_length(note) between 1 and 300),
  constraint affiliate_earnings_source_valid check (source in ('manual', 'import')),
  constraint affiliate_earnings_import_has_reference check (source = 'manual' or reference is not null)
);
comment on table public.affiliate_earnings is 'Commissions as reported by the affiliate programs, entered or imported by the admin. Never calculated from clicks or replies.';
create index affiliate_earnings_date_idx on public.affiliate_earnings (earned_on desc, created_at desc);

create trigger set_updated_at before update on public.affiliate_earnings
  for each row execute function public.set_updated_at();
create trigger audit_row_change after insert or update or delete on public.affiliate_earnings
  for each row execute function private.audit_row_change();

alter table public.affiliate_earnings enable row level security;
revoke all on table public.affiliate_earnings from anon, authenticated;
grant select, insert, update, delete on table public.affiliate_earnings to authenticated;
grant all on table public.affiliate_earnings to service_role;
create policy "Admins manage earnings"
  on public.affiliate_earnings for all to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

-- One row per status that has entries. The four are never added up.
create function public.earnings_totals(p_from date, p_to date, p_network text default null)
returns table (status text, amount numeric, entries bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select e.status, sum(e.amount), count(*)
  from public.affiliate_earnings e
  where e.earned_on between p_from and p_to
    and (p_network is null or e.affiliate_network = p_network)
  group by e.status;
$$;

-- All rows or none. p_rows items: {earned_on, affiliate_network, status, amount, reference, note}
create function public.import_earnings(p_rows jsonb)
returns table (added bigint, updated bigint)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_before bigint;
  v_written bigint;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 1000 then
    raise exception 'expected an array of at most 1000 rows' using errcode = '22023';
  end if;
  select count(*) into v_before
  from jsonb_to_recordset(p_rows) as r(affiliate_network text, reference text)
  join public.affiliate_earnings e using (affiliate_network, reference);

  insert into public.affiliate_earnings as e
    (earned_on, affiliate_network, status, amount, reference, note, source)
  select r.earned_on, r.affiliate_network, r.status, r.amount, r.reference, r.note, 'import'
  from jsonb_to_recordset(p_rows) as r(
    earned_on date, affiliate_network text, status text, amount numeric, reference text, note text
  )
  on conflict (affiliate_network, reference) do update
  set earned_on = excluded.earned_on, status = excluded.status, amount = excluded.amount,
      note = coalesce(excluded.note, e.note), source = 'import';
  get diagnostics v_written = row_count;
  return query select v_written - v_before, v_before;
end;
$$;

-- -----------------------------------------------------------------------------
-- Privileges
-- -----------------------------------------------------------------------------
do $$
declare
  fn regprocedure;
begin
  -- Triggers and internal helpers
  foreach fn in array array[
    'private.remember_match()',
    'private.keep_event_counts()',
    'private.keep_reply_counts()',
    'private.guard_click_setting()',
    'private.clicks_enabled()'
  ]::regprocedure[]
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
  end loop;

  -- Called by the app's server only, after it checked the request.
  revoke all on function public.record_shop_event(text, text) from public, anon, authenticated;
  grant execute on function public.record_shop_event(text, text) to service_role;

  foreach fn in array array[
    'private.ist_day_start(date)',
    'private.ist_hour(timestamptz)',
    'private.is_match_reason(text)',
    'private.comment_metrics(text, text, boolean)',
    'private.reply_metric(text, text)',
    'private.analytics_facts(date, date)',
    'public.analytics_snapshot()',
    'public.analytics_series(date, date)',
    'public.analytics_top_reels(date, date, integer, integer)',
    'public.analytics_top_products(date, date, text, integer, integer)',
    'public.product_click_count(uuid)',
    'public.earnings_totals(date, date, text)',
    'public.import_earnings(jsonb)'
  ]::regprocedure[]
  loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated, service_role', fn);
  end loop;
end;
$$;
