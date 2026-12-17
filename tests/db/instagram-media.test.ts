import { beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase } from "../support/pglite-supabase";

/** Saving, marking and searching posts. */
const ADMIN = "11111111-1111-4111-8111-111111111111";
const VIEWER = "22222222-2222-4222-8222-222222222222";
let t: Awaited<ReturnType<typeof createTestDatabase>>;
let acc: string;
let productId: string;
let linkId: string;

type Row = Record<string, unknown>;
const service = <T = Row>(sql: string) => t.as("service_role", null, () => t.rows<T>(sql));
const admin = <T = Row>(sql: string) => t.as("authenticated", ADMIN, () => t.rows<T>(sql));
const item = (id: string, extra: object = {}) => ({
  ig_media_id: id,
  caption: `Caption ${id}`,
  media_type: "VIDEO",
  media_product_type: "REELS",
  thumbnail_url: "https://cdn.test/t.jpg",
  media_url: "https://cdn.test/v.mp4",
  permalink: `https://www.instagram.com/reel/${id}/`,
  published_at: "2026-12-01T00:00:00Z",
  is_comment_enabled: true,
  ...extra,
});
const begin = async () =>
  (
    await service<{ run_id: string | null; blocked: string | null }>(
      `select * from public.begin_instagram_media_sync('${acc}', '${ADMIN}')`,
    )
  )[0]!;
const save = async (run: string | null, items: object[], captions = true) =>
  (
    await service<{ ok: boolean }>(
      `select public.save_instagram_media('${acc}', ${run ? `'${run}'` : "null"},
       '${JSON.stringify(items)}', ${captions}) as ok`,
    )
  )[0]!.ok;
const finish = (run: string, o: { status?: string; missing?: boolean; from?: string } = {}) =>
  service(
    `select public.finish_instagram_media_sync('${run}', '${o.status ?? "completed"}', null, null,
     true, ${o.missing ?? true}, ${o.from ? `'${o.from}'` : "null"})`,
  );
const sync = async (items: object[], options?: Parameters<typeof finish>[1], captions = true) => {
  await t.db.exec(`update public.instagram_media_sync set finished_at = now() - interval '1 hour'`);
  const { run_id } = await begin();
  await save(run_id, items, captions);
  await finish(run_id!, options);
};
const post = async (id: string) =>
  (await admin(`select * from public.instagram_reels where ig_media_id = '${id}'`))[0]!;
const search = async (args = "") =>
  (
    await admin<{ permalink: string }>(
      `select * from public.search_instagram_media(p_account_id => '${acc}'${args ? `, ${args}` : ""})`,
    )
  ).map((r) => r.permalink.split("/")[4]);

beforeAll(async () => {
  t = await createTestDatabase({ seed: true });
  await t.db.exec(`
    insert into auth.users (id, email) values
      ('${ADMIN}', 'admin@dealkhoj.test'), ('${VIEWER}', 'viewer@dealkhoj.test');
    update public.profiles set role = 'admin' where id = '${ADMIN}';
  `);
  await service(
    `select public.save_instagram_connection('17841400000000001', 'dealkhoj', 'DealKhoj', null,
     'BUSINESS', '{instagram_business_basic}', 'IGAA-token-number-1-0123456789', now() + interval '60 days')`,
  );
  acc = (
    await service<{ id: string }>(`select id from public.instagram_accounts where is_active`)
  )[0]!.id;
  const [link] = await t.rows<{ id: string; product_id: string }>(
    `select id, product_id from public.affiliate_links limit 1`,
  );
  linkId = link!.id;
  productId = link!.product_id;
});

describe("saving", () => {
  it("updates posts instead of duplicating them, and keeps the product", async () => {
    await sync([item("1"), item("1"), item("2")]);
    await admin(
      `update public.instagram_reels set product_id = '${productId}' where ig_media_id = '1' returning id`,
    );
    const before = await post("1");
    await sync([item("1", { caption: "New" }), item("2")]);
    expect(await post("1")).toMatchObject({ id: before.id, caption: "New", product_id: productId });
    expect(
      await admin(`select 1 from public.instagram_reels where instagram_account_id = '${acc}'`),
    ).toHaveLength(2);
  });

  it("keeps stored captions when Meta doesn't give any", async () => {
    await sync([item("1", { caption: null }), item("2")], {}, false);
    expect((await post("1")).caption).toBe("New");
  });
});

describe("missing posts", () => {
  it("marks them after a complete sync, keeps their automations, and restores them", async () => {
    await t.db.exec(
      `insert into public.automations (name, reel_id, product_id, affiliate_link_id,
         trigger_keywords, private_reply_template)
       select 'For 2', id, '${productId}', '${linkId}', '{link}', 'Here: {{link}}'
       from public.instagram_reels where ig_media_id = '2'`,
    );
    await sync([item("1")], { missing: false, status: "partial" });
    expect((await post("2")).missing_since).toBeNull();

    await sync([item("1")]);
    expect(await post("2")).toMatchObject({
      missing_since: expect.any(Date),
      thumbnail_url: null,
      media_url: null,
      caption: "Caption 2",
    });
    expect(await admin(`select 1 from public.automations where name = 'For 2'`)).toHaveLength(1);
    expect(await admin(`select missing_count from public.instagram_media_sync`)).toEqual([
      { missing_count: 1 },
    ]);

    await sync([item("1"), item("2")]);
    expect((await post("2")).missing_since).toBeNull();
  });

  it("leaves posts older than Meta's list alone", async () => {
    await sync([item("1"), item("2"), item("3", { published_at: "2015-01-01T00:00:00Z" })]);
    await sync([item("1"), item("2")], { from: "2020-01-01T00:00:00Z" });
    expect((await post("3")).missing_since).toBeNull();
  });

  it("can't delete a post that has automations", async () => {
    await expect(
      service(`delete from public.instagram_reels where ig_media_id = '2'`),
    ).rejects.toThrow(/foreign key|violates/);
  });
});

describe("runs", () => {
  it("allows one at a time, replaces a stopped one, and respects waiting times", async () => {
    expect((await begin()).blocked).toBe("recent");
    await t.db.exec(
      `update public.instagram_media_sync set finished_at = now() - interval '1 hour'`,
    );
    const old = (await begin()).run_id!;
    expect((await begin()).blocked).toBe("running");

    await t.db.exec(
      `update public.instagram_media_sync set started_at = now() - interval '6 minutes'`,
    );
    const next = (await begin()).run_id!;
    expect(next).not.toBe(old);
    expect(await save(old, [item("99")])).toBe(false);
    expect(await post("99")).toBeUndefined();
    await finish(old);
    expect((await begin()).blocked).toBe("running");

    await finish(next, { status: "partial", missing: false });
    await t.db.exec(`update public.instagram_media_sync set retry_at = now() + interval '1 hour'`);
    expect((await begin()).blocked).toBe("rate_limited");
    await t.db.exec(`update public.instagram_media_sync set retry_at = null`);
  });
});

describe("access", () => {
  it("lets the admin change only the product, and nobody else read anything", async () => {
    await expect(admin(`update public.instagram_reels set caption = 'x'`)).rejects.toThrow(
      /permission denied/,
    );
    await expect(admin(`delete from public.instagram_reels`)).rejects.toThrow(/permission denied/);
    await expect(
      admin(`select * from public.begin_instagram_media_sync('${acc}', '${ADMIN}')`),
    ).rejects.toThrow(/permission denied/);
    await t.as("authenticated", VIEWER, async () => {
      expect(await t.rows(`select * from public.search_instagram_media()`)).toHaveLength(0);
      expect(await t.rows(`select * from public.instagram_media_sync`)).toHaveLength(0);
    });
    await t.as("anon", null, () =>
      expect(t.rows(`select * from public.search_instagram_media()`)).rejects.toThrow(
        /permission denied/,
      ),
    );
  });
});

describe("search", () => {
  it("filters, sorts, pages and treats % and _ as text", async () => {
    await t.db.exec(`delete from public.automations where name = 'For 2';
      delete from public.instagram_reels where instagram_account_id = '${acc}'`);
    await save(null, [
      item("101", { caption: "100% off_now", published_at: "2026-12-03T00:00:00Z" }),
      item("102", { media_product_type: "FEED", published_at: "2026-12-02T00:00:00Z" }),
      item("103", { media_type: "IMAGE", media_product_type: null }),
      item("104", { media_type: "CAROUSEL_ALBUM", media_product_type: null, published_at: null }),
    ]);
    await t.db.exec(`
      update public.instagram_reels set product_id = '${productId}' where ig_media_id = '101';
      update public.instagram_reels set missing_since = now() where ig_media_id = '104';
      insert into public.automations (name, reel_id, product_id, affiliate_link_id,
        trigger_keywords, private_reply_template, is_enabled)
      select 'A' || ig_media_id, id, '${productId}', '${linkId}', '{link}', 'Here: {{link}}', false
      from public.instagram_reels where ig_media_id in ('102', '103');`);

    expect(await search()).toEqual(["101", "102", "103", "104"]);
    expect(await search(`p_sort => 'published_asc'`)).toEqual(["103", "102", "101", "104"]);
    expect(await search(`p_limit => 2, p_offset => 2`)).toEqual(["103", "104"]);
    expect(await search(`p_query => '0% off_'`)).toEqual(["101"]);
    expect(await search(`p_query => '%'`)).toEqual(["101"]);
    expect(await search(`p_type => 'reel'`)).toEqual(["101"]);
    expect(await search(`p_type => 'video'`)).toEqual(["102"]);
    expect(await search(`p_type => 'image'`)).toEqual(["103"]);
    expect(await search(`p_type => 'carousel'`)).toEqual(["104"]);
    expect(await search(`p_product_id => '${productId}'`)).toEqual(["101"]);
    expect(await search(`p_unlinked => true`)).toEqual(["102", "103", "104"]);
    expect(await search(`p_availability => 'missing'`)).toEqual(["104"]);
    expect(await search(`p_automation => 'disabled'`)).toEqual(["102", "103"]);
    expect(await search(`p_automation => 'none'`)).toEqual(["101", "104"]);
    expect(await search(`p_automation => 'enabled'`)).toEqual([]);
  });
});
