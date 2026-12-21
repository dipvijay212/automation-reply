import { beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import { processComments } from "../../supabase/functions/_shared/instagram/process-comments.ts";
import { createStore } from "../../supabase/functions/_shared/instagram/store.ts";
import type { Deps } from "../../supabase/functions/_shared/instagram/types.ts";
import { useDatabase } from "../support/edge-supabase";
import { createTestDatabase } from "../support/pglite-supabase";

/** From a stored comment to the message queue: the real worker, store and SQL. */
const ADMIN = "11111111-1111-4111-8111-111111111111";
const IG_ID = "900000000000001";
let t: Awaited<ReturnType<typeof createTestDatabase>>;
let acc: string;
let deps: Deps;
let info: MockInstance<typeof console.info>;
type Row = Record<string, unknown>;

const accept = (id: string, value: object = {}, key = `comment:${IG_ID}:${id}`) =>
  deps.store.acceptEvents([
    {
      field: "comments",
      account_id: acc,
      ig_entry_id: IG_ID,
      dedupe_key: key,
      payload: {
        value: {
          id,
          text: "LINK please",
          from: { id: "998", username: "someone" },
          media: { id: "501" },
          ...value,
        },
      },
      occurred_at: null,
      ignored: null,
      reason_code: null,
      deleted: false,
    },
  ]);
const run = () => processComments(deps, Date.now() + 10_000);
const outcome = async (id: string) =>
  (
    await t.rows<Row>(
      `select status, reason_code, last_error from public.webhook_events where dedupe_key = 'comment:${IG_ID}:${id}'`,
    )
  )[0];
const queue = () =>
  t.rows<Row>(`select message_type, comment_id, payload, status, product_id is not null as product,
      affiliate_link_id is not null as link from public.message_queue order by created_at`);
const setSwitch = (on: boolean) =>
  t.db.exec(`
    alter table public.settings disable trigger guard_automations_setting;
    update public.settings set value = '${on}' where key = 'automations.enabled';
    alter table public.settings enable trigger guard_automations_setting;`);

beforeAll(async () => {
  t = await createTestDatabase({ seed: true });
  useDatabase(t);
  deps = { store: createStore("", ""), now: () => new Date() } as unknown as Deps;
  await t.db.exec(`
    insert into auth.users (id, email) values ('${ADMIN}', 'admin@dealkhoj.test');
    update public.profiles set role = 'admin' where id = '${ADMIN}';
    update public.instagram_accounts set is_active = true, token_expires_at = now() + interval '50 days';
    delete from public.automations;
    insert into public.instagram_reels (instagram_account_id, ig_media_id, media_type)
      select id, m, 'VIDEO' from public.instagram_accounts, unnest('{501,502}'::text[]) m;
    insert into public.automations (name, reel_id, product_id, affiliate_link_id, trigger_keywords,
        public_reply_template, private_reply_template, is_enabled)
      select 'For 501', (select id from public.instagram_reels where ig_media_id = '501'),
        l.product_id, l.id, '{link}', 'Thanks! Please check your DM.', '{{price}}: {{affiliate_url}}', true
      from public.affiliate_links l where 'instagram_dm' = any (l.allowed_channels) limit 1;`);
  acc = (await t.rows<{ id: string }>(`select id from public.instagram_accounts`))[0]!.id;
});
beforeEach(async () => {
  info = vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  await t.db.exec(`delete from public.message_queue; delete from public.webhook_events;
    delete from public.instagram_test_replies; update public.automations set is_enabled = true`);
  await setSwitch(true);
});

it("turns a matching comment into one queued reply, with the variables filled in", async () => {
  await accept("c1");
  await run();
  expect(await queue()).toEqual([
    {
      message_type: "private_reply",
      comment_id: "c1",
      payload: {
        text: "₹1,299: https://example.com/go/amazon-earbuds?tag=dev",
        public_reply_text: "Thanks! Please check your DM.",
      },
      status: "pending",
      product: true,
      link: true,
    },
  ]);
  expect(await outcome("c1")).toMatchObject({ status: "processed", reason_code: "reply_queued" });
});

it("finds the post of an ad through the original post", async () => {
  await accept("ad", { media: { id: "777", original_media_id: "501" } });
  await run();
  expect(await outcome("ad")).toMatchObject({ reason_code: "reply_queued" });
});

it("records why a comment gets no reply", async () => {
  await accept("unknown", { media: { id: "999" } });
  await accept("none", { media: { id: "502" } });
  await accept("word", { text: "so nice" });
  await accept("own", { from: { id: IG_ID } });
  await run();
  await t.db.exec(`update public.automations set is_enabled = false`);
  await accept("paused");
  await run();
  for (const [id, code] of [
    ["unknown", "unknown_reel"],
    ["none", "no_automation"],
    ["word", "no_keyword_match"],
    ["own", "own_comment"],
    ["paused", "automation_inactive"],
  ] as const) {
    expect(await outcome(id)).toEqual({
      status: "ignored",
      reason_code: code,
      last_error: expect.stringMatching(/\w.*\.$/),
    });
  }
  expect(await queue()).toHaveLength(0);
});

describe("duplicates", () => {
  it("repeated and parallel deliveries and workers give one job", async () => {
    await Promise.all(Array.from({ length: 5 }, () => accept("c1")));
    await Promise.all([run(), run(), run()]);
    await accept("c1");
    await run();
    expect(await queue()).toHaveLength(1);
  });

  it("a second event for the same comment is ignored", async () => {
    await accept("c1");
    await accept("c1", {}, "another-key");
    await run();
    expect(await queue()).toHaveLength(1);
    expect(
      await t.rows(`select 1 from public.webhook_events where reason_code = 'already_replied'`),
    ).toHaveLength(1);
  });

  it("a comment that got a test reply isn't answered again", async () => {
    await t.db.exec(`insert into public.instagram_test_replies
      (instagram_account_id, comment_id, message_text, status) values ('${acc}', 'c1', 'Test', 'unknown')`);
    await accept("c1");
    await run();
    expect(await outcome("c1")).toMatchObject({ reason_code: "already_replied" });
  });

  it("the database refuses a second reply, whatever its key", async () => {
    await accept("c1");
    await run();
    await expect(
      t.db.exec(`insert into public.message_queue (instagram_account_id, message_type, comment_id,
        payload, idempotency_key) values ('${acc}', 'private_reply', 'c1', '{"text": "x"}', 'other')`),
    ).rejects.toThrow(/one_reply_per_comment/);
  });

  it("a worker that lost its claim queues nothing", async () => {
    await accept("c1");
    const [comment] = await deps.store.claimComments();
    const reply = {
      action: "reply" as const,
      automationId: (await t.rows<{ id: string }>(`select id from public.automations`))[0]!.id,
      privateText: "x",
      publicText: null,
      deadline: new Date().toISOString(),
    };
    await setSwitch(false);
    expect(await deps.store.queuePrivateReply(comment!, reply)).toBe("lost");
    expect(await queue()).toHaveLength(0);
  });
});

it("cancels unsent replies when automations are switched off", async () => {
  await accept("c1");
  await run();
  await setSwitch(false);
  expect((await queue())[0]).toMatchObject({ status: "cancelled" });
  expect(await outcome("c1")).toMatchObject({ reason_code: "automations_off" });
});

it("tries again after an unexpected error, and unlocks the comment", async () => {
  await accept("c1");
  const load = vi.spyOn(deps.store, "loadCommentContext").mockRejectedValueOnce(new Error("down"));
  await run();
  load.mockRestore();
  expect(await outcome("c1")).toMatchObject({ status: "queued", last_error: "down" });
  await t.db.exec(`update public.webhook_events set next_attempt_at = now()`);
  await run();
  expect(await outcome("c1")).toMatchObject({ reason_code: "reply_queued" });
});

it("logs IDs and reasons as JSON, without names or text", async () => {
  await accept("c1");
  await accept("c2", { text: "my number is 123" });
  await run();
  const lines = info.mock.calls.map(([line]) => JSON.parse(line as string));
  expect(lines).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ event: "reply_queued", comment_id: "c1" }),
      expect.objectContaining({ event: "comment_ignored", reason: "no_keyword_match" }),
    ]),
  );
  expect(JSON.stringify(lines)).not.toMatch(/someone|my number|LINK/);
});

it("routes the same keyword on two different reels to each reel's mapped product", async () => {
  const [secondProduct] = await t.as("authenticated", ADMIN, () =>
    t.rows<{ id: string }>(`
      insert into public.products (name, slug, category, display_price, original_price, price_last_verified_at, is_active, is_published)
      values ('Desk Lamp', 'desk-lamp-test', 'home', 899, 1499, now(), true, true)
      returning id`),
  );
  const [secondLink] = await t.as("authenticated", ADMIN, () =>
    t.rows<{ id: string }>(`
      insert into public.affiliate_links
        (product_id, retailer, affiliate_network, original_url, affiliate_url, is_active, verification_status, last_verified_at, allowed_channels, channel_approvals)
      values (
        '${secondProduct!.id}', 'flipkart', 'flipkart_affiliate', 'https://www.flipkart.com/desk-lamp',
        'https://example.com/go/desk-lamp?aff=dk', true, 'verified', now(),
        array['instagram_dm'],
        '{"instagram_dm": {"confirmed": true}}'::jsonb
      )
      returning id`),
  );
  const [secondAutomation] = await t.as("authenticated", ADMIN, () =>
    t.rows<{ id: string }>(`
      insert into public.automations (name, reel_id, product_id, affiliate_link_id, trigger_keywords,
          public_reply_template, private_reply_template, is_enabled)
      values (
        'For 502',
        (select id from public.instagram_reels where ig_media_id = '502'),
        '${secondProduct!.id}',
        '${secondLink!.id}',
        '{link}',
        null,
        '{{product_name}}: {{affiliate_url}}',
        true
      )
      returning id`),
  );

  try {
    await accept("c_reel_1", { media: { id: "501" }, text: "LINK please" });
    await accept("c_reel_2", { media: { id: "502" }, text: "LINK please" });
    await run();

    const rows = await t.rows<{ comment_id: string; product_id: string; payload: { text: string } }>(`
      select comment_id, product_id, payload
      from public.message_queue
      where comment_id in ('c_reel_1', 'c_reel_2')
      order by comment_id`);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.comment_id).toBe("c_reel_1");
    expect(rows[0]!.payload.text).toContain("https://example.com/go/amazon-earbuds?tag=dev");
    expect(rows[1]!.comment_id).toBe("c_reel_2");
    expect(rows[1]!.product_id).toBe(secondProduct!.id);
    expect(rows[1]!.payload.text).toBe("Desk Lamp: https://example.com/go/desk-lamp?aff=dk");
  } finally {
    await t.db.exec(`
      delete from public.message_queue where comment_id in ('c_reel_1', 'c_reel_2');
      delete from public.automations where id = '${secondAutomation!.id}';
      delete from public.affiliate_links where id = '${secondLink!.id}';
      delete from public.products where id = '${secondProduct!.id}';`);
  }
});

it("keeps the functions and queue changes away from the admin", async () => {
  for (const sql of [
    `select public.load_comment_context('${ADMIN}', '{}', 'x')`,
    `select public.queue_private_reply('${ADMIN}', 1, '${ADMIN}', 'x', null, now())`,
    `select public.ignore_webhook_event('${ADMIN}', 1, 'x', 'x')`,
    `update public.message_queue set status = 'queued'`,
  ]) {
    await expect(t.as("authenticated", ADMIN, () => t.rows(sql))).rejects.toThrow(/permission/);
  }
});
