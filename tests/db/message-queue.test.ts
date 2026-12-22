import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestDatabase } from "../support/pglite-supabase";

/** Leases, cancellation, review and scheduling in SQL. Sending: message-sending.test.ts. */
const ADMIN = "11111111-1111-4111-8111-111111111111";
const VIEWER = "22222222-2222-4222-8222-222222222222";
let t: Awaited<ReturnType<typeof createTestDatabase>>;
let acc: string;
let product: string;
let link: string;
let automation: string;
type Row = Record<string, unknown>;
type Job = { id: string; attempts: number };

const service = <T = Row>(sql: string) => t.as("service_role", null, () => t.rows<T>(sql));
const admin = <T = Row>(sql: string) => t.as("authenticated", ADMIN, () => t.rows<T>(sql));
const claim = (limit = 1) =>
  service<Job>(`select * from public.claim_message_jobs(${limit}) order by comment_id`);
const begin = async ({ id, attempts }: Job) =>
  (
    await service<{ ok: boolean }>(`select public.begin_message_send('${id}', ${attempts}) as ok`)
  )[0]!.ok;
const finish = async ({ id, attempts }: Job, rest: string) =>
  (
    await service<{ s: string | null }>(
      `select public.finish_message('${id}', ${attempts}, ${rest}) as s`,
    )
  )[0]!.s;
const job = async (comment = "c1") =>
  (await t.rows<Row>(`select * from public.message_queue where comment_id = '${comment}'`))[0]!;
const add = (comment = "c1") =>
  t.db.exec(`
    with e as (insert into public.webhook_events (field, instagram_account_id, dedupe_key, payload,
        signature_valid, status) values ('comments', '${acc}', '${comment}', '{}', true, 'processed') returning id)
    insert into public.message_queue (instagram_account_id, automation_id, product_id, affiliate_link_id,
        webhook_event_id, message_type, comment_id, payload, idempotency_key, expires_at)
      select '${acc}', '${automation}', '${product}', '${link}', e.id, 'private_reply', '${comment}',
        '{"text": "Hi", "public_reply_text": "Check your DM"}', '${comment}', now() + interval '7 days' from e`);
const setSwitch = (on: boolean) =>
  t.db.exec(`
    alter table public.settings disable trigger guard_automations_setting;
    update public.settings set value = '${on}' where key = 'automations.enabled';
    alter table public.settings enable trigger guard_automations_setting;`);
const makeUncertain = async (comment = "c1") => {
  await add(comment);
  const [taken] = await claim();
  await begin(taken!);
  await finish(taken!, `'uncertain', 'no_clear_answer', 'Timeout'`);
};

beforeAll(async () => {
  t = await createTestDatabase({ seed: true });
  await t.db.exec(`
    insert into auth.users (id, email) values ('${ADMIN}', 'admin@dealkhoj.test'), ('${VIEWER}', 'v@x.test');
    update public.profiles set role = 'admin' where id = '${ADMIN}';
    update public.instagram_accounts set is_active = true, token_expires_at = now() + interval '50 days';
    -- Supabase's Cron and pg_net, recording what they were asked to do.
    create schema cron; create schema net;
    create table cron.job (jobname text primary key, schedule text, command text);
    create table cron.job_run_details (end_time timestamptz);
    create function cron.schedule(n text, s text, c text) returns bigint language sql as
      $$ insert into cron.job values (n, s, c) on conflict (jobname) do update
         set schedule = excluded.schedule, command = excluded.command; select 1::bigint $$;
    create table net.calls (url text, headers jsonb);
    create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}',
      headers jsonb default '{}', timeout_milliseconds integer default 1000) returns bigint language sql as
      $$ insert into net.calls values (url, headers); select 1::bigint $$;`);
  acc = (await t.rows<{ id: string }>(`select id from public.instagram_accounts`))[0]!.id;
  const [row] = await t.rows<{ id: string; product_id: string }>(
    `select id, product_id from public.affiliate_links where 'instagram_dm' = any (allowed_channels)`,
  );
  link = row!.id;
  product = row!.product_id;
});
beforeEach(async () => {
  await t.db.exec(`delete from public.message_queue; delete from public.webhook_events;
    delete from public.message_logs; delete from public.automations; delete from net.calls;
    update public.products set is_active = true, archived_at = null where id = '${product}';
    update public.affiliate_links set is_active = true where id = '${link}';
    update public.settings set value = '700' where key = 'messages.private_replies_per_hour';
    update public.instagram_accounts set sending_paused_until = null`);
  await setSwitch(true);
  automation = (
    await t.rows<{
      id: string;
    }>(`insert into public.automations (name, product_id, affiliate_link_id,
        trigger_keywords, private_reply_template, is_enabled)
      values ('A', '${product}', '${link}', '{link}', '{{affiliate_url}}', true) returning id`)
  )[0]!.id;
});

describe("leases", () => {
  it("give each job to one worker, until the lease runs out", async () => {
    await add("c1");
    await add("c2");
    const taken = await Promise.all([claim(), claim(), claim()]);
    expect(new Set(taken.flat().map((j) => j.id)).size).toBe(2);
    expect(taken.flat()).toHaveLength(2);

    await t.db.exec(
      `update public.message_queue set lease_expires_at = now() - interval '1 second'`,
    );
    const again = await claim(5);
    expect(again.map((j) => j.attempts)).toEqual([2, 2]);
    // The first worker comes back too late.
    const old = taken.flat()[0]!;
    expect(await begin(old)).toBe(false);
    expect(await finish(old, `'accepted', 'reply_sent', null, null, 'mid'`)).toBeNull();
  });

  it("never hand out a job whose call had started", async () => {
    await add();
    const [taken] = await claim();
    expect(await begin(taken!)).toBe(true);
    expect(await begin(taken!)).toBe(false);
    await t.db.exec(
      `update public.message_queue set lease_expires_at = now() - interval '1 second'`,
    );
    expect(await claim()).toHaveLength(0);
    expect(await job()).toMatchObject({ status: "uncertain", completed_at: expect.any(Date) });
  });
});

describe("retries", () => {
  it("wait for their time, and end as expired when that's past the deadline", async () => {
    await add();
    const [first] = await claim();
    expect(
      await finish(first!, `'failed', 'rate_limited', 'Slow', now() + interval '1 hour'`),
    ).toBe("pending");
    expect(await claim()).toHaveLength(0);
    await t.db.exec(`update public.message_queue set next_attempt_at = now()`);
    const [second] = await claim();
    expect(
      await finish(second!, `'failed', 'rate_limited', 'Slow', now() + interval '8 days'`),
    ).toBe("expired");
    expect(await job()).toMatchObject({ status: "expired", reason_code: "reply_window_expired" });
  });

  it("slow down when Meta reports high usage, at the configured level", async () => {
    await add();
    const [taken] = await claim();
    await begin(taken!);
    await finish(
      taken!,
      `'accepted', 'reply_sent', null, null, 'mid', null, '{"response": {"used_percent": 91}}'`,
    );
    const [account] = await t.rows<Row>(
      `select sending_paused_until > now() as paused from public.instagram_accounts`,
    );
    expect(account).toEqual({ paused: true });
  });

  it("use the configured hourly limit", async () => {
    await t.db.exec(
      `update public.settings set value = '1' where key = 'messages.private_replies_per_hour'`,
    );
    await add("c1");
    await add("c2");
    const [first] = await claim();
    await begin(first!);
    expect(await claim()).toHaveLength(0);
  });
});

describe("waiting jobs are cancelled at once", () => {
  const cases: [string, () => Promise<unknown>, string][] = [
    [
      "automation paused",
      () => admin(`update public.automations set is_enabled = false returning id`),
      "automation_inactive",
    ],
    ["automation deleted", () => admin(`delete from public.automations`), "automation_inactive"],
    [
      "product inactive",
      () =>
        admin(`update public.products set is_active = false, is_published = false
        where id = '${product}'`),
      "product_inactive",
    ],
    [
      "link inactive",
      () => admin(`update public.affiliate_links set is_active = false where id = '${link}'`),
      "dm_not_approved",
    ],
    ["main switch off", () => setSwitch(false), "automations_off"],
  ];
  it.each(cases)("%s", async (_name, change, reason) => {
    await add();
    await change();
    expect(await job()).toMatchObject({ status: "cancelled", reason_code: reason });
    expect(await t.rows(`select status, reason_code from public.webhook_events`)).toEqual([
      { status: "ignored", reason_code: reason },
    ]);
  });

  it("and a job that a worker holds is stopped right before the call", async () => {
    await add();
    const [taken] = await claim();
    await admin(`update public.products set is_active = false, is_published = false
      where id = '${product}'`);
    expect(await begin(taken!)).toBe(false);
    expect(await job()).toMatchObject({ status: "cancelled", reason_code: "product_inactive" });
  });
});

describe("review of uncertain jobs", () => {
  const review = (id: unknown, outcome: string, user = ADMIN) =>
    t.as("authenticated", user, () =>
      t.rows(`select public.review_message('${id}', '${outcome}')`),
    );

  it("records what the admin found", async () => {
    await makeUncertain("c1");
    await makeUncertain("c2");
    await review((await job("c1")).id, "confirmed_sent");
    await review((await job("c2")).id, "not_sent");
    expect(await job("c1")).toMatchObject({
      status: "accepted",
      reason_code: "confirmed_sent",
      meta_message_id: null,
      reviewed_by: ADMIN,
    });
    expect(await job("c2")).toMatchObject({ status: "failed", reason_code: "not_sent" });
    // No public "check your DM": Meta itself never confirmed the message.
    expect(
      await t.rows(`select 1 from public.message_queue where message_type = 'comment_reply'`),
    ).toEqual([]);
    await expect(review((await job("c1")).id, "send_again")).rejects.toMatchObject({
      code: "DK030",
    });
  });

  it("sends again only when asked, once, and only while it's allowed", async () => {
    await makeUncertain();
    const { id } = await job();
    expect(await claim()).toHaveLength(0);
    await t.db.exec(`update public.message_queue set expires_at = now() - interval '1 second'`);
    await expect(review(id, "send_again")).rejects.toMatchObject({
      code: "DK031",
      detail: "reply_window_expired",
    });
    await t.db.exec(`update public.message_queue set expires_at = now() + interval '1 day'`);
    await review(id, "send_again");
    const [taken] = await claim();
    expect(taken).toMatchObject({ id, attempts: 2, max_attempts: 2 });
    expect(await begin(taken!)).toBe(true);
  });

  it("is for the admin only, who can't change jobs directly", async () => {
    await makeUncertain();
    const { id } = await job();
    await expect(review(id, "not_sent", VIEWER)).rejects.toThrow(/permission denied/);
    await expect(
      t.as("anon", null, () => t.rows(`select public.review_message('${id}', 'not_sent')`)),
    ).rejects.toThrow(/permission denied/);
    await expect(admin(`update public.message_queue set status = 'pending'`)).rejects.toThrow(
      /permission denied/,
    );
  });
});

it("can't be marked as accepted without Meta's ID", async () => {
  await add();
  const [taken] = await claim();
  await expect(finish(taken!, `'accepted', 'reply_sent'`)).rejects.toThrow(/accepted_has_proof/);
});

describe("scheduling", () => {
  const SECRET = "s".repeat(64);
  const run = async () =>
    (await t.rows<{ called: boolean }>(`select private.run_message_worker() as called`))[0]!.called;
  const calls = () => t.rows<{ url: string; headers: Row }>(`select * from net.calls`);
  beforeAll(() =>
    t.db.exec(`select private.schedule_jobs('https://ref.supabase.co', '${"old".repeat(20)}');
      select private.schedule_jobs('https://ref.supabase.co', '${SECRET}')`),
  );

  it("sets up four jobs without the secret in them, and can be repeated", async () => {
    const jobs = await t.rows<{ jobname: string; command: string }>(
      `select * from cron.job order by 1`,
    );
    expect(jobs.map((j) => j.jobname)).toEqual([
      "poll-instagram-comments",
      "purge-webhook-events",
      "refresh-instagram-token",
      "send-private-reply",
    ]);
    expect(JSON.stringify(jobs)).not.toContain(SECRET);
    for (const [url, secret] of [
      ["http://ref.supabase.co", SECRET],
      ["https://ref.supabase.co", "short"],
    ]) {
      await expect(t.rows(`select private.schedule_jobs('${url}', '${secret}')`)).rejects.toThrow(
        /must/,
      );
    }
  });

  it("calls the worker only when work is due and may be sent", async () => {
    expect(await run()).toBe(false);
    await add();
    // The webhook's own run gets a head start.
    expect(await run()).toBe(false);
    await t.db.exec(`update public.message_queue set created_at = now() - interval '1 minute'`);
    expect(await run()).toBe(true);
    expect(await calls()).toEqual([
      {
        url: "https://ref.supabase.co/functions/v1/send-private-reply",
        headers: { "Content-Type": "application/json", "x-cron-secret": SECRET },
      },
    ]);
    await t.db.exec(
      `update public.instagram_accounts set sending_paused_until = now() + interval '5 minutes'`,
    );
    expect(await run()).toBe(false);
    await t.db.exec(`update public.instagram_accounts set sending_paused_until = null;
      update public.message_queue set next_attempt_at = now() + interval '5 minutes'`);
    expect(await run()).toBe(false);
    await t.db.exec(`update public.message_queue set status = 'cancelled', completed_at = now();
      update public.webhook_events set status = 'queued', next_attempt_at = now(), received_at = now() - interval '1 minute'`);
    expect(await run()).toBe(true);
  });

  it("ends stuck jobs inside the database, without a function call", async () => {
    await add();
    const [taken] = await claim();
    await begin(taken!);
    await t.db.exec(
      `update public.message_queue set lease_expires_at = now() - interval '1 second'`,
    );
    expect(await run()).toBe(false);
    expect(await job()).toMatchObject({ status: "uncertain" });
  });

  it("refreshes the token only while there's one to refresh", async () => {
    const refresh = async () =>
      (await t.rows<{ called: boolean }>(`select private.run_token_refresh() as called`))[0]!
        .called;
    expect(await refresh()).toBe(true);
    expect((await calls())[0]!.url).toMatch(/refresh-instagram-token$/);
    await t.db.exec(
      `update public.instagram_accounts set token_expires_at = now() - interval '1 day'`,
    );
    expect(await refresh()).toBe(false);
    await t.db.exec(
      `update public.instagram_accounts set token_expires_at = now() + interval '50 days'`,
    );
  });

  it("cleans up old jobs and Cron's history, but not what waits for review", async () => {
    await makeUncertain("c1");
    await add("c2");
    await t.db.exec(`update public.message_queue set completed_at = now() - interval '91 days'
        where comment_id = 'c1';
      update public.message_queue set status = 'cancelled', completed_at = now() - interval '91 days'
        where comment_id = 'c2';
      insert into cron.job_run_details values (now() - interval '4 days'), (now());
      select private.run_cleanup();`);
    expect(await t.rows(`select comment_id from public.message_queue`)).toEqual([
      { comment_id: "c1" },
    ]);
    expect(await t.rows(`select 1 from cron.job_run_details`)).toHaveLength(1);
  });

  it("stays out of reach of every API role", async () => {
    for (const role of ["anon", "authenticated", "service_role"] as const) {
      for (const sql of [
        `select private.schedule_jobs('https://x.y', '${SECRET}')`,
        `select private.call_edge_function('health')`,
        `select private.run_message_worker()`,
      ]) {
        await expect(t.as(role, ADMIN, () => t.rows(sql))).rejects.toThrow(/permission denied/);
      }
    }
  });
});

it("counts Edge Function calls per day, caller and function", async () => {
  for (const failed of [false, true]) {
    await service(`select public.record_function_call('send-private-reply', 'cron', ${failed})`);
  }
  expect(
    await admin(`select function_name, caller, calls, failures from public.edge_function_calls`),
  ).toEqual([{ function_name: "send-private-reply", caller: "cron", calls: 2, failures: 1 }]);
});
