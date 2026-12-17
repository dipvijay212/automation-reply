import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestDatabase } from "../support/pglite-supabase";

/** Storing, queueing, claiming and erasing webhook events. */
const ADMIN = "11111111-1111-4111-8111-111111111111";
let t: Awaited<ReturnType<typeof createTestDatabase>>;
let acc: string;

type Row = Record<string, unknown>;
const service = <T = Row>(sql: string) => t.as("service_role", null, () => t.rows<T>(sql));
const item = (key: string, extra: object = {}) => ({
  field: "comments",
  account_id: acc,
  ig_entry_id: "17841400000000001",
  dedupe_key: key,
  payload: { value: { id: key, text: "LINK", media: { id: "501" } } },
  occurred_at: null,
  ignored: null,
  deleted: false,
  ...extra,
});
const accept = (...items: object[]) =>
  service(`select public.accept_webhook_events('${JSON.stringify(items)}')`);
const event = async (key: string) =>
  (await t.rows<Row>(`select * from public.webhook_events where dedupe_key = '${key}'`))[0];
const claim = () =>
  service<{ id: string; dedupe_key: string; attempts: number }>(
    `select * from public.claim_webhook_events()`,
  );
const finish = async (id: string, attempt: number, rest: string) =>
  (
    await service<{ ok: boolean }>(
      `select public.finish_webhook_event('${id}', ${attempt}, ${rest}) as ok`,
    )
  )[0]!.ok;
const setSwitch = (on: boolean) =>
  t.db.exec(`
    alter table public.settings disable trigger guard_automations_setting;
    update public.settings set value = '${on}' where key = 'automations.enabled';
    alter table public.settings enable trigger guard_automations_setting;`);

beforeAll(async () => {
  t = await createTestDatabase({ seed: true });
  await t.db.exec(`
    insert into auth.users (id, email) values ('${ADMIN}', 'admin@dealkhoj.test');
    update public.profiles set role = 'admin' where id = '${ADMIN}';
    update public.instagram_accounts set is_active = true;
    update public.affiliate_links set channel_approvals = '{"instagram_dm": {"confirmed": true}}',
      allowed_channels = '{instagram_dm}';
    insert into public.instagram_reels (instagram_account_id, ig_media_id, media_type)
      select id, '501', 'VIDEO' from public.instagram_accounts;
    insert into public.automations (name, reel_id, product_id, affiliate_link_id, trigger_keywords,
        private_reply_template, is_enabled)
      select 'For 501', (select id from public.instagram_reels where ig_media_id = '501'),
        product_id, id, '{link}', 'Hi', true from public.affiliate_links limit 1;`);
  acc = (await t.rows<{ id: string }>(`select id from public.instagram_accounts`))[0]!.id;
});
beforeEach(async () => {
  await t.db.exec(`delete from public.webhook_events`);
  await setSwitch(true);
});

describe("accepting", () => {
  it("stores each event once and counts repeats", async () => {
    await accept(item("a"), item("a"), item("b"));
    await accept(item("a", { payload: { value: { id: "a", text: "changed" } } }));
    expect(await t.rows(`select 1 from public.webhook_events`)).toHaveLength(2);
    expect(await event("a")).toMatchObject({
      delivery_count: 2,
      payload: { value: { text: "LINK" } },
    });
  });

  it("queues every comment, but nothing else and nothing while they're off", async () => {
    await accept(
      item("comment"),
      item("other-post", { payload: { value: { id: "x", media: { id: "999" } } } }),
      item("live", { field: "live_comments" }),
      item("dm", { field: "messages" }),
      item("ours", { ignored: "Sent by the connected account itself", reason_code: "own_comment" }),
    );
    const list = async () =>
      Object.fromEntries(
        (
          await t.rows<{ dedupe_key: string; status: string; reason_code: string | null }>(
            `select dedupe_key, status, reason_code from public.webhook_events`,
          )
        ).map((r) => [r.dedupe_key, [r.status, r.reason_code]]),
      );
    expect(await list()).toEqual({
      comment: ["queued", null],
      "other-post": ["queued", null],
      live: ["received", null],
      dm: ["received", null],
      ours: ["ignored", "own_comment"],
    });
    // Switching off also cancels what was waiting.
    await setSwitch(false);
    await accept(item("off"));
    expect(await list()).toMatchObject({
      comment: ["ignored", "automations_off"],
      "other-post": ["ignored", "automations_off"],
      off: ["received", "automations_off"],
    });
  });

  it("drops events of an account that was disconnected meanwhile", async () => {
    await t.db.exec(`update public.instagram_accounts set is_active = false`);
    await accept(item("late"));
    await t.db.exec(`update public.instagram_accounts set is_active = true`);
    expect(await event("late")).toBeUndefined();
  });

  it("erases a deleted message, in either order, and cancels its work", async () => {
    const deleted = {
      payload: { value: { id: "m" } },
      ignored: "Deleted by the sender",
      deleted: true,
    };
    await accept(item("m"));
    expect((await event("m"))!.status).toBe("queued");
    await accept(item("m", deleted));
    expect(await event("m")).toMatchObject({ status: "ignored", payload: { value: { id: "m" } } });

    await accept(item("n", deleted));
    await accept(item("n"));
    expect(JSON.stringify(await event("n"))).not.toContain("LINK");
  });
});

describe("the queue", () => {
  it("hands out an event once, and takes it back from a dead worker", async () => {
    await accept(item("a"));
    const [first] = await claim();
    expect(first).toMatchObject({ dedupe_key: "a", attempts: 1 });
    expect(await claim()).toHaveLength(0);

    await t.db.exec(`update public.webhook_events set locked_at = now() - interval '6 minutes'`);
    const [second] = await claim();
    expect(second!.attempts).toBe(2);
    expect(await finish(first!.id, 1, `'processed'`)).toBe(false);
    expect(await finish(second!.id, 2, `'processed'`)).toBe(true);
    expect(await event("a")).toMatchObject({ status: "processed", processed_at: expect.any(Date) });
  });

  it("retries later and gives up after 5 attempts", async () => {
    await accept(item("a"));
    for (let attempt = 1; attempt <= 5; attempt++) {
      const [job] = await claim();
      expect(await finish(job!.id, attempt, `'failed', 'busy', now() + interval '1 hour'`)).toBe(
        true,
      );
      expect(await claim()).toHaveLength(0);
      await t.db.exec(`update public.webhook_events set next_attempt_at = now()`);
    }
    expect(await claim()).toHaveLength(0);
    expect((await event("a"))!.status).toBe("failed");
  });

  it("is cancelled by switching automations off", async () => {
    await accept(item("a"));
    await setSwitch(false);
    await setSwitch(true);
    expect(await claim()).toHaveLength(0);
    expect((await event("a"))!.status).toBe("ignored");
  });
});

it("deletes events after the retention period", async () => {
  await accept(item("old"), item("new"));
  await t.db.exec(`update public.webhook_events set last_delivered_at = now() - interval '31 days'
    where dedupe_key = 'old'`);
  expect(await service(`select public.purge_webhook_events() as n`)).toEqual([{ n: 1 }]);
  expect(await event("new")).toBeDefined();
});

it("is out of reach for the admin and visitors, who can't change events either", async () => {
  for (const sql of [
    `select public.accept_webhook_events('[]')`,
    `select * from public.claim_webhook_events()`,
    `select public.purge_webhook_events()`,
    `update public.webhook_events set status = 'received'`,
  ]) {
    await expect(t.as("authenticated", ADMIN, () => t.rows(sql))).rejects.toThrow(/permission/);
    await expect(t.as("anon", null, () => t.rows(sql))).rejects.toThrow(/permission/);
  }
});
