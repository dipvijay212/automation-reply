import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { IGNORE_REASONS } from "../../supabase/functions/_shared/automation/decide.ts";
import { createTestDatabase } from "../support/pglite-supabase";

/** Dashboard and analytics numbers, shop click counting and commission records. */
const ADMIN = "11111111-1111-4111-8111-111111111111";
const VIEWER = "22222222-2222-4222-8222-222222222222";

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>;
type Numbers = Record<string, unknown>;
let t: TestDb;
let account: string;
let nextId = 0;

const asAdmin = <T>(fn: () => Promise<T>) => t.as("authenticated", ADMIN, fn);
const adminRows = <T = Numbers>(sql: string) => asAdmin(() => t.rows<T>(sql));
const product = async (code: string) =>
  (
    await t.rows<{ id: string }>(`select id from public.products where product_code = '${code}'`)
  )[0]!.id;
const reel = async (mediaId: string) =>
  (
    await t.rows<{ id: string }>(
      `select id from public.instagram_reels where ig_media_id = '${mediaId}'`,
    )
  )[0]!.id;

async function comment(at: string, reason: string | null, media = "900", field = "comments") {
  const [row] = await t.rows<{ id: string }>(`
    insert into public.webhook_events
      (field, instagram_account_id, payload, signature_valid, status, reason_code, received_at)
    values ('${field}', '${account}', '${JSON.stringify({ value: { id: "c", media: { id: media } } })}',
      true, 'ignored', ${reason ? `'${reason}'` : "null"}, '${at}')
    returning id`);
  return row!.id;
}

async function reply(at: string, status: string, code = "DK-0001", type = "private_reply") {
  nextId += 1;
  const done = !["pending", "processing"].includes(status);
  await t.db.exec(`
    insert into public.message_queue
      (instagram_account_id, product_id, message_type, comment_id, payload, idempotency_key, status,
       meta_message_id, completed_at, lease_expires_at)
    values ('${account}', '${await product(code)}', '${type}', 'c${nextId}', '{"text":"hi"}', 'k${nextId}',
      '${status}', ${status === "accepted" ? `'m${nextId}'` : "null"}, ${done ? `'${at}'` : "null"},
      ${status === "processing" ? "now() + interval '5 minutes'" : "null"})`);
}

const series = (from: string, to: string) =>
  adminRows(`select * from public.analytics_series('${from}', '${to}')`);
/** Sums the series like the app does, leaving out zeros. */
async function totals(from = "2026-12-01", to = "2026-12-31") {
  const sum: Record<string, number> = {};
  for (const row of await series(from, to)) {
    for (const [key, value] of Object.entries(row)) {
      if (key !== "bucket" && Number(value) > 0) sum[key] = (sum[key] ?? 0) + Number(value);
    }
  }
  return sum;
}

beforeAll(async () => {
  t = await createTestDatabase();
  await t.db.exec(`
    insert into auth.users (id, email) values ('${ADMIN}', 'admin@dealkhoj.test'), ('${VIEWER}', 'viewer@example.com');
    update public.profiles set role = 'admin' where id = '${ADMIN}';
    insert into public.products (product_code, name, slug, is_active, is_published) values
      ('DK-0001', 'Shirt', 'a', true, true), ('DK-0002', 'Bottle', 'b', true, true),
      ('DK-0003', 'Draft', 'c', true, false);
    insert into public.affiliate_links
      (product_id, retailer, affiliate_network, original_url, affiliate_url, allowed_channels, channel_approvals)
      select id, 'amazon', 'earnkaro', 'https://example.com/x', 'https://example.com/' || slug,
        '{public_page}', '{"public_page": {"confirmed": true}}' from public.products where slug <> 'b';
    insert into public.instagram_accounts (ig_user_id, username, account_type, is_active)
      values ('178', 'dealkhoj', 'BUSINESS', true);
    insert into public.instagram_reels (instagram_account_id, ig_media_id, caption, media_type, media_product_type, missing_since)
      select a.id, m.id, m.id, 'VIDEO', m.kind, m.missing
      from public.instagram_accounts a, (values
        ('900', 'REELS', null), ('901', 'REELS', null), ('902', 'REELS', now()), ('903', 'FEED', null)
      ) as m(id, kind, missing);
  `);
  account = (await t.rows<{ id: string }>("select id from public.instagram_accounts"))[0]!.id;
});

beforeEach(async () => {
  await t.db.exec(`
    delete from public.message_queue; delete from public.webhook_events;
    delete from public.analytics_counts; delete from public.affiliate_earnings;
    update public.settings set value = 'false' where key in ('analytics.clicks_enabled', 'public_page.enabled');
  `);
});

describe("what counts", () => {
  it("knows for every decision whether a keyword matched", async () => {
    const before = [
      "invalid_connection",
      "wrong_account",
      "invalid_event",
      "own_comment",
      "unknown_reel",
      "no_automation",
      "automation_inactive",
      "no_keyword_match",
    ];
    for (const code of Object.keys(IGNORE_REASONS)) {
      const [row] = await t.rows<{ v: boolean }>(`select private.is_match_reason('${code}') as v`);
      expect(row!.v, code).toBe(!before.includes(code));
    }
  });

  it("counts customers' comments, not our own or other events", async () => {
    const at = "2026-12-10T06:00:00Z";
    for (const reason of [
      null,
      "no_keyword_match",
      "unknown_reel",
      "reply_sent",
      "template_invalid",
    ])
      await comment(at, reason);
    for (const reason of ["own_comment", "wrong_account", "invalid_event"])
      await comment(at, reason);
    await comment(at, null, "900", "messages");
    expect(await totals()).toEqual({ comments_received: 5, comments_matched: 2 });
  });

  it("remembers a match when the waiting reply is cancelled", async () => {
    const id = await comment("2026-12-10T06:00:00Z", "reply_queued");
    await t.db.exec(
      `update public.webhook_events set reason_code = 'automations_off' where id = '${id}'`,
    );
    expect(await totals()).toEqual({ comments_received: 1, comments_matched: 1 });
  });

  it("counts finished private replies by outcome", async () => {
    const at = "2026-12-10T06:00:00Z";
    for (const status of [
      "accepted",
      "accepted",
      "failed",
      "uncertain",
      "cancelled",
      "expired",
      "pending",
    ])
      await reply(at, status);
    await reply(at, "accepted", "DK-0001", "comment_reply");
    expect(await totals()).toEqual({
      replies_accepted: 2,
      replies_failed: 1,
      replies_uncertain: 1,
    });
  });
});

describe("time", () => {
  it("cuts days at midnight in India", async () => {
    await comment("2026-12-09T18:29:59Z", null); // 23:59:59 on the 9th
    await comment("2026-12-09T18:30:00Z", null); // 00:00:00 on the 10th
    await comment("2026-12-10T18:29:59Z", null);
    await comment("2026-12-10T18:30:00Z", null); // the 11th
    const days = await series("2026-12-08", "2026-12-11");
    expect(
      days.map((d) => [(d.bucket as Date).toISOString(), Number(d.comments_received)]),
    ).toEqual([
      ["2026-12-07T18:30:00.000Z", 0],
      ["2026-12-08T18:30:00.000Z", 1],
      ["2026-12-09T18:30:00.000Z", 2],
      ["2026-12-10T18:30:00.000Z", 1],
    ]);
  });

  it("shows a single day by the hour", async () => {
    await comment("2026-12-10T06:29:00Z", null); // 11:59
    await comment("2026-12-10T06:31:00Z", null); // 12:01
    const hours = await series("2026-12-10", "2026-12-10");
    expect(hours).toHaveLength(24);
    expect(hours.flatMap((h, i) => (Number(h.comments_received) ? [i] : []))).toEqual([11, 12]);
  });
});

describe("purged rows", () => {
  it("keep counting, per reel and product, without personal data", async () => {
    const at = "2026-12-10T06:00:00Z";
    await comment(at, "reply_sent", "900");
    await comment(at, "no_keyword_match", "900");
    await comment(at, "no_keyword_match", "901");
    await comment(at, "no_keyword_match", "unknown");
    await comment(at, "own_comment");
    await reply(at, "accepted");
    await reply(at, "failed", "DK-0002");
    await reply(at, "cancelled");
    const read = async () => ({
      totals: await totals(),
      reels: await adminRows(
        "select * from public.analytics_top_reels('2026-12-01', '2026-12-31')",
      ),
      products: await adminRows(
        "select * from public.analytics_top_products('2026-12-01', '2026-12-31')",
      ),
    });

    const live = await read();
    expect(live.totals).toEqual({
      comments_received: 4,
      comments_matched: 1,
      replies_accepted: 1,
      replies_failed: 1,
    });
    await asAdmin(() => t.db.exec("delete from public.webhook_events where status = 'ignored'"));
    await t.db.exec("delete from public.message_queue");
    expect(await read()).toEqual(live);

    // Later rows of the same hour add up.
    await comment(at, "reply_sent", "900");
    expect((await totals()).comments_received).toBe(5);
    await t.db.exec("delete from public.webhook_events");
    expect((await totals()).comments_received).toBe(5);
    expect(
      await t.rows(
        `select n from public.analytics_counts where metric = 'comment_received' and subject_id = '${await reel("900")}'`,
      ),
    ).toEqual([{ n: 3 }]);
  });
});

describe("top lists", () => {
  it("rank reels by matched comments and page through them", async () => {
    const at = "2026-12-10T06:00:00Z";
    for (let i = 0; i < 3; i++) await comment(at, "no_keyword_match", "900");
    for (let i = 0; i < 2; i++) await comment(at, "reply_sent", "901");
    const page = (offset: number) =>
      adminRows(
        `select * from public.analytics_top_reels('2026-12-10', '2026-12-10', 1, ${offset})`,
      );
    expect(await page(0)).toMatchObject([
      {
        caption: "901",
        comments_received: 2,
        comments_matched: 2,
        comments_replied: 2,
        total_count: 2,
      },
    ]);
    expect(await page(1)).toMatchObject([
      { caption: "900", comments_received: 3, comments_matched: 0 },
    ]);
    expect(
      await adminRows("select * from public.analytics_top_reels('2026-12-11', '2026-12-11')"),
    ).toEqual([]);
  });

  it("rank products by accepted replies or by clicks", async () => {
    await reply("2026-12-10T06:00:00Z", "accepted", "DK-0001");
    await t.db.exec(`insert into public.analytics_counts values
      ('2026-12-10T05:30:00Z', 'list_click', '${await product("DK-0002")}', 4),
      ('2026-12-10T05:30:00Z', 'product_click', '${await product("DK-0002")}', 1),
      ('2026-12-10T05:30:00Z', 'product_view', '${await product("DK-0002")}', 10)`);
    const codes = async (sort: string) =>
      (
        await adminRows(
          `select * from public.analytics_top_products('2026-12-10', '2026-12-10', '${sort}')`,
        )
      ).map((row) => [row.product_code, row.replies_accepted, row.clicks, row.product_page_clicks]);
    expect(await codes("replies")).toEqual([
      ["DK-0001", 1, 0, 0],
      ["DK-0002", 0, 5, 1],
    ]);
    expect((await codes("clicks")).map(([code]) => code)).toEqual(["DK-0002", "DK-0001"]);
  });
});

describe("snapshot", () => {
  it("counts the current state", async () => {
    for (const status of ["pending", "processing", "uncertain", "accepted"])
      await reply("2026-12-10T06:00:00Z", status);
    expect(await adminRows("select * from public.analytics_snapshot()")).toEqual([
      {
        products: 3,
        archived_products: 0,
        published_products: 2,
        instagram_accounts: 1,
        reels: 2,
        active_automations: 0,
        automations_on: false,
        pending_messages: 2,
        uncertain_messages: 1,
      },
    ]);
  });
});

describe("shop clicks", () => {
  const record = async (code: string, event: string) =>
    (
      await t.as("service_role", null, () =>
        t.rows<{ v: boolean }>(`select public.record_shop_event('${code}', '${event}') as v`),
      )
    )[0]!.v;
  const switchOn = () =>
    t.db.exec("update public.settings set value = 'true' where key = 'analytics.clicks_enabled'");

  it("are counted only while the page and the counting are on", async () => {
    expect(await record("DK-0001", "list_click")).toBe(false);
    await switchOn();
    expect(await record("DK-0001", "list_click")).toBe(false);
    await t.switchPublicPageOn();
    expect(
      await t.as("anon", null, () => t.rows("select * from public.get_public_page()")),
    ).toMatchObject([{ enabled: true, clicks_enabled: true }]);

    expect(await record("DK-0001", "list_click")).toBe(true);
    expect(await record("DK-0001", "product_click")).toBe(true);
    expect(await record("DK-0001", "product_click")).toBe(true);
    expect(await record("DK-0001", "product_view")).toBe(true);
    expect(await t.rows("select metric, n from public.analytics_counts order by metric")).toEqual([
      { metric: "list_click", n: 1 },
      { metric: "product_click", n: 2 },
      { metric: "product_view", n: 1 },
    ]);
    const id = await product("DK-0001");
    expect(await adminRows(`select public.product_click_count('${id}') as n`)).toEqual([{ n: 3 }]);
  });

  it("need a published product with an approved link", async () => {
    await t.switchPublicPageOn();
    await switchOn();
    expect(await record("DK-0002", "list_click")).toBe(false); // no link
    expect(await record("DK-0003", "list_click")).toBe(false); // not published
    expect(await record("DK-9999", "list_click")).toBe(false);
    await expect(record("DK-0001", "purchase")).rejects.toMatchObject({ code: "22023" });
    expect(await t.rows("select * from public.analytics_counts")).toEqual([]);
  });

  it("can't be recorded by visitors or admins directly", async () => {
    for (const [role, sub] of [
      ["anon", null],
      ["authenticated", ADMIN],
    ] as const) {
      await t.as(role, sub, async () => {
        await expect(
          t.db.query("select public.record_shop_event('DK-0001', 'list_click')"),
        ).rejects.toThrow(/permission denied/);
        await expect(
          t.db.query(
            "insert into public.analytics_counts values (now(), 'list_click', gen_random_uuid(), 1)",
          ),
        ).rejects.toThrow(/permission denied/);
      });
    }
  });
});

describe("commissions", () => {
  const row = (reference: string, over = {}) => ({
    earned_on: "2026-12-10",
    affiliate_network: "earnkaro",
    status: "pending",
    amount: 12.5,
    reference,
    note: null,
    ...over,
  });
  const load = (rows: unknown[]) =>
    adminRows(`select * from public.import_earnings('${JSON.stringify(rows)}')`);

  it("keep the four statuses apart", async () => {
    await load([
      row("a", { status: "estimated", amount: 100 }),
      row("b", { status: "confirmed", amount: 50 }),
      row("c", { status: "confirmed", amount: -20 }),
      row("d", { status: "paid", amount: 7, earned_on: "2026-11-30" }),
    ]);
    const read = (args: string) =>
      adminRows(`select * from public.earnings_totals(${args}) order by status`);
    expect(await read("'2026-12-01', '2026-12-31'")).toEqual([
      { status: "confirmed", amount: "30.00", entries: 2 },
      { status: "estimated", amount: "100.00", entries: 1 },
    ]);
    expect(await read("'2026-12-01', '2026-12-31', 'cuelinks'")).toEqual([]);
  });

  it("update an entry that is imported again", async () => {
    expect(await load([row("a", { note: "Order 1" }), row("b")])).toEqual([
      { added: 2, updated: 0 },
    ]);
    expect(await load([row("b", { status: "confirmed", amount: 11 }), row("c")])).toEqual([
      { added: 1, updated: 1 },
    ]);
    expect(
      await adminRows("select reference, status, amount from public.affiliate_earnings order by 1"),
    ).toEqual([
      { reference: "a", status: "pending", amount: "12.50" },
      { reference: "b", status: "confirmed", amount: "11.00" },
      { reference: "c", status: "pending", amount: "12.50" },
    ]);
  });

  it("import everything or nothing", async () => {
    await expect(load([row("a"), row("b", { status: "shipped" })])).rejects.toMatchObject({
      code: "23514",
    });
    expect(await t.rows("select * from public.affiliate_earnings")).toEqual([]);
  });

  it("are visible to admins only", async () => {
    await load([row("a")]);
    await t.as("authenticated", VIEWER, async () => {
      expect(
        await t.rows("select * from public.earnings_totals('2026-01-01', '2026-12-31')"),
      ).toEqual([]);
      await expect(
        t.db.query(`select public.import_earnings('${JSON.stringify([row("z")])}')`),
      ).rejects.toThrow(/row-level security/);
    });
  });
});

describe("report access", () => {
  it("gives others nothing", async () => {
    await comment("2026-12-10T06:00:00Z", null);
    await t.as("authenticated", VIEWER, async () => {
      const [row] = await t.rows(
        "select * from public.analytics_series('2026-12-10', '2026-12-10') where comments_received > 0",
      );
      expect(row).toBeUndefined();
      expect(await t.rows("select products, reels from public.analytics_snapshot()")).toEqual([
        { products: 0, reels: 0 },
      ]);
    });
    await t.as("anon", null, async () => {
      await expect(t.db.query("select public.analytics_snapshot()")).rejects.toThrow(
        /permission denied/,
      );
    });
  });
});

describe("upgrade", () => {
  it("keeps recorded clicks and earlier matches", async () => {
    const old = await createTestDatabase({ before: "20261229", seed: true });
    await old.db.exec(`
      insert into public.click_analytics (affiliate_link_id, product_id, clicked_at, is_bot)
        select l.id, l.product_id, v.at::timestamptz, v.bot from (select * from public.affiliate_links limit 1) l,
        (values ('2026-12-10T06:00:00Z', false), ('2026-12-10T06:10:00Z', false), ('2026-12-10T06:10:00Z', true)) v(at, bot);
      insert into public.webhook_events (field, payload, signature_valid, status, reason_code)
        values ('comments', '{}', true, 'processed', 'reply_sent'), ('comments', '{}', true, 'ignored', 'no_automation');
    `);
    await old.migrateRest();
    expect(await old.rows("select metric, n from public.analytics_counts")).toEqual([
      { metric: "list_click", n: 2 },
    ]);
    expect(await old.rows("select reason_code from public.webhook_events where matched")).toEqual([
      { reason_code: "reply_sent" },
    ]);
  });
});
