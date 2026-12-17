import { beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import {
  REQUIRED_PERMISSIONS,
  createMetaClient,
} from "../../supabase/functions/_shared/instagram/meta.ts";
import { createStore } from "../../supabase/functions/_shared/instagram/store.ts";
import type { Deps } from "../../supabase/functions/_shared/instagram/types.ts";
import {
  handleSendPrivateReply,
  runWorker,
} from "../../supabase/functions/_shared/instagram/worker.ts";
import { useDatabase } from "../support/edge-supabase";
import { createTestDatabase } from "../support/pglite-supabase";

/**
 * From a stored comment to Meta and back: the real worker, store and SQL with a
 * fake Meta. Proves nothing about Meta itself.
 */
const ADMIN = "11111111-1111-4111-8111-111111111111";
const IG_ID = "17841400000000001";
const TOKEN = "IGAA-secret-token-0123456789";
let t: Awaited<ReturnType<typeof createTestDatabase>>;
let deps: Deps;
let info: MockInstance<typeof console.info>;
let acc: string;
type Row = Record<string, unknown>;
type Answer = { status?: number; body?: unknown } | "timeout";
let answers: { comment: Answer; dm: Answer; reply: Answer };
let calls: { kind: keyof typeof answers; url: URL; init: RequestInit }[];
let onCall: (kind: keyof typeof answers) => Promise<unknown> | void;

const metaError = (code: number, subcode?: number, status = 400): Answer => ({
  status,
  body: {
    error: {
      message: `Nope ${TOKEN}`,
      type: "OAuthException",
      code,
      error_subcode: subcode,
      fbtrace_id: "trace",
    },
  },
});
const commentedAt = (ageMs: number): Answer => ({
  body: { id: "c1", text: "LINK", timestamp: new Date(Date.now() - ageMs).toISOString() },
});
const sends = () => calls.filter((c) => c.kind !== "comment").map((c) => c.kind);

const accept = (id = "c1") =>
  deps.store.acceptEvents([
    {
      field: "comments",
      account_id: acc,
      ig_entry_id: IG_ID,
      dedupe_key: `comment:${IG_ID}:${id}`,
      payload: {
        value: {
          id,
          text: "LINK",
          from: { id: "998", username: "someone" },
          media: { id: "501" },
        },
      },
      occurred_at: null,
      ignored: null,
      reason_code: null,
      deleted: false,
    },
  ]);
const job = async (type = "private_reply") =>
  (await t.rows<Row>(`select * from public.message_queue where message_type = '${type}'`))[0];
const event = async () =>
  (await t.rows<Row>(`select status, reason_code, last_error from public.webhook_events`))[0];
const logs = () =>
  t.rows<Row>(
    `select message_type, status, error_code, details from public.message_logs order by created_at`,
  );
/** Makes waiting retries due, as if time had passed. */
const later = () =>
  t.db.exec(`update public.message_queue set next_attempt_at = now() where status = 'pending';
    update public.instagram_accounts set sending_paused_until = null`);
const setSwitch = (on: boolean) =>
  t.db.exec(`
    alter table public.settings disable trigger guard_automations_setting;
    update public.settings set value = '${on}' where key = 'automations.enabled';
    alter table public.settings enable trigger guard_automations_setting;`);
const connect = () =>
  t.as("service_role", null, () =>
    t.rows(`select public.save_instagram_connection('${IG_ID}', 'dealkhoj', null, null, 'BUSINESS',
      '{${REQUIRED_PERMISSIONS.join(",")}}', '${TOKEN}', now() + interval '50 days')`),
  );

beforeAll(async () => {
  t = await createTestDatabase({ seed: true });
  useDatabase(t);
  await connect();
  acc = (
    await t.rows<{ id: string }>(
      `select id from public.instagram_accounts where ig_user_id = '${IG_ID}'`,
    )
  )[0]!.id;
  await t.db.exec(`
    insert into auth.users (id, email) values ('${ADMIN}', 'admin@dealkhoj.test');
    update public.profiles set role = 'admin' where id = '${ADMIN}';
    delete from public.automations;
    insert into public.instagram_reels (instagram_account_id, ig_media_id, media_type)
      values ('${acc}', '501', 'VIDEO');
    insert into public.automations (name, reel_id, product_id, affiliate_link_id, trigger_keywords,
        public_reply_template, private_reply_template, is_enabled)
      select 'A', (select id from public.instagram_reels where ig_media_id = '501'),
        l.product_id, l.id, '{link}', 'Thanks! Please check your DM.', 'Here: {{affiliate_url}}', true
      from public.affiliate_links l where 'instagram_dm' = any (l.allowed_channels) limit 1;`);
});
beforeEach(async () => {
  info = vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  await connect();
  await t.db.exec(`delete from public.message_logs; delete from public.message_queue;
    delete from public.webhook_events; update public.automations set is_enabled = true;
    update public.instagram_accounts set sending_paused_until = null;
    update public.affiliate_links set is_active = true where 'instagram_dm' = any (allowed_channels)`);
  await setSwitch(true);
  calls = [];
  onCall = () => undefined;
  answers = {
    comment: commentedAt(60_000),
    dm: { body: { recipient_id: "777", message_id: "mid.1" } },
    reply: { body: { id: "17873440459141029" } },
  };
  deps = {
    store: createStore("", ""),
    meta: createMetaClient({
      appId: "app",
      appSecret: "secret",
      version: "v27.0",
      fetch: (async (input: string, init: RequestInit = {}) => {
        const url = new URL(input);
        const kind = url.pathname.endsWith("/messages")
          ? "dm"
          : url.pathname.endsWith("/replies")
            ? "reply"
            : "comment";
        calls.push({ kind, url, init });
        await onCall(kind);
        const answer = answers[kind];
        if (answer === "timeout") throw new Error(`timed out: ${input}`);
        return Response.json(answer.body, { status: answer.status ?? 200 });
      }) as typeof fetch,
    }),
    config: { cronSecret: "cron-secret" },
    now: () => new Date(),
    background: () => undefined,
  } as unknown as Deps;
});

describe("a matching comment", () => {
  it("gets one private reply, then the public reply", async () => {
    await accept();
    await runWorker(deps);
    expect(calls.map((c) => c.kind)).toEqual(["comment", "dm", "reply"]);

    const [, dm, reply] = calls;
    expect(dm!.url.href).toBe(`https://graph.instagram.com/v27.0/${IG_ID}/messages`);
    expect(dm!.init.headers).toMatchObject({ Authorization: `Bearer ${TOKEN}` });
    expect(JSON.parse(dm!.init.body as string)).toEqual({
      recipient: { comment_id: "c1" },
      message: { text: "Here: https://example.com/go/amazon-earbuds?tag=dev" },
    });
    expect(reply!.url.href).toBe("https://graph.instagram.com/v27.0/c1/replies");
    expect(JSON.parse(reply!.init.body as string)).toEqual({
      message: "Thanks! Please check your DM.",
    });

    expect(await job()).toMatchObject({ status: "accepted", meta_message_id: "mid.1" });
    expect(await job("comment_reply")).toMatchObject({
      status: "accepted",
      meta_message_id: "17873440459141029",
    });
    expect(await event()).toEqual({
      status: "processed",
      reason_code: "reply_sent",
      last_error: "Meta accepted the private reply",
    });
  });

  it("is never answered twice, also by parallel workers and repeated deliveries", async () => {
    await Promise.all([accept(), accept(), accept()]);
    await Promise.all([runWorker(deps), runWorker(deps), runWorker(deps)]);
    await accept();
    await runWorker(deps);
    expect(sends()).toEqual(["dm", "reply"]);
  });
});

describe("before sending", () => {
  it("asks Meta how old the comment is, and stops after 7 days", async () => {
    answers.comment = commentedAt(7 * 24 * 60 * 60 * 1000 + 1000);
    await accept();
    await runWorker(deps);
    expect(sends()).toEqual([]);
    expect(await job()).toMatchObject({ status: "expired" });
    expect(await event()).toMatchObject({ status: "ignored", reason_code: "reply_window_expired" });
  });

  it("never sends a waiting reply past its deadline", async () => {
    answers.comment = "timeout";
    await accept();
    await runWorker(deps);
    await t.db.exec(`update public.message_queue set expires_at = now() - interval '1 second'`);
    await later();
    await runWorker(deps);
    expect(sends()).toEqual([]);
    expect(await job()).toMatchObject({ status: "expired", reason_code: "reply_window_expired" });
  });

  it("doesn't answer a deleted comment", async () => {
    answers.comment = metaError(100, 33);
    await accept();
    await runWorker(deps);
    expect(sends()).toEqual([]);
    expect(await job()).toMatchObject({ status: "failed", reason_code: "comment_not_found" });
  });

  it("retries an outage safely, and gives up after the last attempt", async () => {
    answers.comment = "timeout";
    await accept();
    for (let i = 1; i <= 3; i++) {
      await runWorker(deps);
      expect(await job()).toMatchObject({ attempts: i, status: i < 3 ? "pending" : "failed" });
      await later();
    }
    await runWorker(deps);
    expect(calls).toHaveLength(3);
    expect(await event()).toMatchObject({ status: "failed", reason_code: "meta_unreachable" });
  });

  it("checks again that it's still allowed, right up to the call", async () => {
    for (const [change, reason] of [
      [() => setSwitch(false), "automations_off"],
      [() => t.db.exec(`update public.automations set is_enabled = false`), "automation_inactive"],
      [
        () =>
          t.db.exec(`update public.affiliate_links set is_active = false
            where 'instagram_dm' = any (allowed_channels)`),
        "dm_not_approved",
      ],
    ] as const) {
      await t.db.exec(`delete from public.message_queue; delete from public.webhook_events`);
      // It changes while the worker is reading the comment.
      onCall = async (kind) => {
        if (kind === "comment") await change();
      };
      await accept();
      await runWorker(deps);
      expect(await job()).toMatchObject({ status: "cancelled", reason_code: reason });
      onCall = () => undefined;
      await setSwitch(true);
      await t.db.exec(`update public.affiliate_links set is_active = true
        where 'instagram_dm' = any (allowed_channels);
        update public.automations set is_enabled = true`);
    }
    expect(sends()).toEqual([]);
  });

  it("fails clearly when the token has expired", async () => {
    await accept();
    onCall = () => undefined;
    vi.spyOn(deps.store, "getConnection").mockImplementation(async () => ({
      accountId: acc,
      connectionId: "x",
      igUserId: IG_ID,
      username: "dealkhoj",
      accessToken: TOKEN,
      permissions: [...REQUIRED_PERMISSIONS],
      expiresAt: new Date(Date.now() - 1000).toISOString(),
      refreshedAt: null,
      health: "ok",
    }));
    await runWorker(deps);
    expect(calls).toHaveLength(0);
    expect(await job()).toMatchObject({ status: "failed", reason_code: "invalid_connection" });
  });
});

describe("when Meta doesn't accept it", () => {
  it("records a refusal, posts nothing public and doesn't try again", async () => {
    answers.dm = metaError(100, 2534025);
    await accept();
    await runWorker(deps);
    await later();
    await runWorker(deps);
    expect(sends()).toEqual(["dm"]);
    expect(await job()).toMatchObject({ status: "failed", meta_message_id: null });
    expect(await job("comment_reply")).toBeUndefined();
    expect(await event()).toMatchObject({ status: "failed", reason_code: "comment_not_eligible" });
  });

  it("never resends or claims success after an unclear answer", async () => {
    for (const unclear of ["timeout", metaError(2, undefined, 500), { body: {} }] as Answer[]) {
      await t.db.exec(`delete from public.message_queue; delete from public.webhook_events`);
      calls = [];
      answers.dm = unclear;
      await accept();
      await runWorker(deps);
      await later();
      await runWorker(deps);
      expect(sends()).toEqual(["dm"]);
      expect(await job()).toMatchObject({ status: "uncertain", meta_message_id: null });
      expect(await event()).toMatchObject({ status: "failed", reason_code: "no_clear_answer" });
    }
  });

  it("never resends when the worker died during the call", async () => {
    await accept();
    vi.spyOn(deps.store, "finishMessage").mockRejectedValueOnce(new Error("down"));
    expect(await runWorker(deps)).toMatchObject({ ok: false });
    await t.db.exec(
      `update public.message_queue set lease_expires_at = now() - interval '1 second'`,
    );
    await runWorker(deps);
    expect(sends()).toEqual(["dm"]);
    expect(await job()).toMatchObject({ status: "uncertain" });
  });

  it("remembers a revoked token and a missing permission", async () => {
    answers.dm = metaError(10);
    await accept();
    await runWorker(deps);
    answers.dm = metaError(190, 463);
    await accept("c2");
    await runWorker(deps);
    const [account] = await t.rows<Row>(
      `select health, permission_error from public.instagram_accounts where id = '${acc}'`,
    );
    expect(account).toEqual({
      health: "token_invalid",
      permission_error: expect.stringMatching(/permission/),
    });
  });

  it("keeps a failed public reply apart from the accepted private one", async () => {
    answers.reply = metaError(100);
    await accept();
    await runWorker(deps);
    expect(await job()).toMatchObject({ status: "accepted" });
    expect(await job("comment_reply")).toMatchObject({ status: "failed" });
    expect(await event()).toMatchObject({
      status: "processed",
      reason_code: "reply_sent",
      last_error: expect.stringMatching(/public reply was not posted/),
    });
  });
});

describe("rate limits", () => {
  it("pause the whole account, then continue", async () => {
    answers.dm = metaError(613, 2534040);
    await accept("c1");
    await accept("c2");
    await runWorker(deps);
    expect(sends()).toEqual(["dm"]);
    await runWorker(deps);
    expect(sends()).toEqual(["dm"]);

    answers.dm = { body: { recipient_id: "777", message_id: "mid.2" } };
    await later();
    await runWorker(deps);
    expect(sends()).toEqual(["dm", "dm", "dm", "reply", "reply"]);
  });

  it("stay below Meta's 750 private replies an hour", async () => {
    await t.db
      .exec(`insert into public.message_queue (instagram_account_id, message_type, comment_id,
        payload, idempotency_key, status, meta_message_id, send_started_at, completed_at)
      select '${acc}', 'private_reply', 'old' || n, '{"text": "x"}', 'old' || n, 'accepted', 'm' || n, now(), now()
      from generate_series(1, 700) n`);
    await accept();
    await runWorker(deps);
    expect(sends()).toEqual([]);
    await t.db.exec(`update public.message_queue set send_started_at = now() - interval '61 minutes'
      where comment_id like 'old%'`);
    await runWorker(deps);
    expect(sends()).toEqual(["dm", "reply"]);
  });
});

it("stores metadata without the token, and logs no personal data", async () => {
  answers.dm = metaError(10);
  await accept();
  await runWorker(deps);
  expect(await logs()).toEqual([
    {
      message_type: "private_reply",
      status: "failed",
      error_code: "permission_denied",
      details: {
        duration_ms: expect.any(Number),
        request: expect.objectContaining({ method: "POST", comment_id: "c1", attempt: 1 }),
        response: expect.objectContaining({ http_status: 400, code: 10, trace_id: "trace" }),
      },
    },
  ]);
  const tables = JSON.stringify([
    await t.rows(`select * from public.message_logs`),
    await t.rows(`select * from public.message_queue`),
    await event(),
  ]);
  const printed = JSON.stringify([info.mock.calls, vi.mocked(console.error).mock.calls]);
  expect(tables).not.toContain(TOKEN);
  expect(printed).not.toMatch(new RegExp(`${TOKEN}|someone|LINK|example\\.com`));
});

it("the function needs the cron secret", async () => {
  const call = (headers: Record<string, string>) =>
    handleSendPrivateReply(new Request("https://fn.test", { method: "POST", headers }), deps);
  await accept();
  expect((await call({})).status).toBe(401);
  expect((await call({ "x-cron-secret": "wrong" })).status).toBe(401);
  expect(calls).toHaveLength(0);
  const response = await call({ "x-cron-secret": "cron-secret" });
  expect(await response.json()).toEqual({ ok: true, data: { comments: 1, messages: 2 } });
});

it("keeps the sending functions away from the admin and visitors", async () => {
  for (const sql of [
    `select public.begin_message_send('${ADMIN}', 1)`,
    `select public.finish_message('${ADMIN}', 1, 'sent', 'x')`,
  ]) {
    await expect(t.as("authenticated", ADMIN, () => t.rows(sql))).rejects.toThrow(/permission/);
    await expect(t.as("anon", null, () => t.rows(sql))).rejects.toThrow(/permission/);
  }
});
