import { beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase } from "../support/pglite-supabase";

/** The /shop switch, what visitors can read, and who may change it. */
const ADMIN = "11111111-1111-4111-8111-111111111111";
const VIEWER = "22222222-2222-4222-8222-222222222222";

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>;
type Row = {
  product_code: string;
  links: { retailer: string; network: string; url: string }[];
  total_count: number;
};
let t: TestDb;

const asAdmin = <T>(fn: () => Promise<T>) => t.as("authenticated", ADMIN, fn);
const anonRows = <T>(sql: string) => t.as("anon", null, () => t.rows<T>(sql));
const set = (key: string, value: string) =>
  asAdmin(() =>
    t.db.query(`update public.settings set value = '${value}' where key = 'public_page.${key}'`),
  );
const search = async (args = "") =>
  (await anonRows<Row>(`select * from public.get_published_products(${args})`))
    .map((row) => row.product_code)
    .sort();
const product = async (code: string) =>
  (await anonRows<Row>(`select * from public.get_published_product('${code}')`))[0];

const APPROVED = `'{public_page}', '{"public_page": {"confirmed": true}}'`;
const addLink = (code: string, retailer: string, url: string, approval = `'{}', '{}'`) =>
  asAdmin(() =>
    t.db.exec(`insert into public.affiliate_links
      (product_id, retailer, affiliate_network, original_url, affiliate_url, allowed_channels, channel_approvals)
      select id, '${retailer}', 'earnkaro', 'https://example.com/x', '${url}', ${approval}
      from public.products where product_code = '${code}'`),
  );

beforeAll(async () => {
  t = await createTestDatabase();
  await t.db.exec(`
    insert into auth.users (id, email) values ('${ADMIN}', 'admin@dealkhoj.test'), ('${VIEWER}', 'viewer@example.com');
    update public.profiles set role = 'admin' where id = '${ADMIN}';
    insert into public.products (product_code, name, slug, category, is_active, is_published, is_featured, created_at)
    values
      ('DK-0001', 'Blue 100% Cotton Shirt', 'a', 'fashion', true, true, true, now() - interval '3 days'),
      ('DK-0002', 'Steel Bottle', 'b', 'home', true, true, false, now() - interval '2 days'),
      ('DK-0003', 'Unpublished Shoes', 'c', 'shoes', true, false, false, now()),
      ('DK-0004', 'Inactive Lamp', 'd', 'lamps', false, true, false, now());
  `);
});

describe("switching the page on", () => {
  it("is off by default", async () => {
    expect(await anonRows("select * from public.get_public_page()")).toEqual([
      { enabled: false, contact_email: null, clicks_enabled: false },
    ]);
  });

  it("is refused without an approved link on a published product", async () => {
    await set("contact_email", '"hello@dealkhoj.test"');
    await addLink("DK-0001", "amazon", "https://ekaro.in/unapproved");
    await addLink("DK-0003", "amazon", "https://ekaro.in/unpublished", APPROVED);
    await expect(set("enabled", "true")).rejects.toMatchObject({ code: "DK040" });
  });

  it("is refused without a contact address", async () => {
    await addLink("DK-0002", "flipkart", "https://ekaro.in/bottle?b=2&a=1#x", APPROVED);
    await set("contact_email", '""');
    await expect(set("enabled", "true")).rejects.toMatchObject({ code: "DK041" });
  });

  it("shows nothing while the page is off", async () => {
    expect(await search()).toEqual([]);
    expect(await product("DK-0002")).toBeUndefined();
    expect(await anonRows("select * from public.get_published_filters()")).toEqual([
      { categories: [], retailers: [] },
    ]);
  });

  it("is impossible for visitors and other users", async () => {
    const sql = `update public.settings set value = 'true' where key = 'public_page.enabled'`;
    await expect(t.as("anon", null, () => t.db.query(sql))).rejects.toThrow(/permission denied/);
    const result = await t.as("authenticated", VIEWER, () => t.db.query(sql));
    expect(result.affectedRows).toBe(0);
  });

  it("works for the admin and then needs the contact address", async () => {
    await set("contact_email", '"hello@dealkhoj.test"');
    await set("enabled", "true");
    await expect(set("contact_email", '""')).rejects.toMatchObject({ code: "DK041" });
    await expect(set("enabled", '"yes"')).rejects.toThrow(/true or false/);
    expect(await anonRows("select * from public.get_public_page()")).toEqual([
      { enabled: true, contact_email: "hello@dealkhoj.test", clicks_enabled: false },
    ]);
  });
});

describe("what visitors see", () => {
  it("only active and published products", async () => {
    expect(await search()).toEqual(["DK-0001", "DK-0002"]);
    expect(await product("DK-0003")).toBeUndefined();
    expect(await product("DK-0004")).toBeUndefined();
  });

  it("only approved links, with the URL unchanged", async () => {
    expect((await product("DK-0001"))!.links).toEqual([]);
    expect((await product("dk-0002"))!.links).toEqual([
      { retailer: "flipkart", network: "earnkaro", url: "https://ekaro.in/bottle?b=2&a=1#x" },
    ]);
  });

  it("one link per retailer, the verified one first", async () => {
    await addLink("DK-0002", "flipkart", "https://ekaro.in/second", APPROVED);
    await asAdmin(() =>
      t.db
        .query(`update public.affiliate_links set verification_status = 'verified', last_verified_at = now()
        where affiliate_url = 'https://ekaro.in/second'`),
    );
    expect((await product("DK-0002"))!.links.map((link) => link.url)).toEqual([
      "https://ekaro.in/second",
    ]);
  });

  it.each([
    ["p_query => 'bottle'", ["DK-0002"]],
    ["p_query => ' dk 0001 '", ["DK-0001"]],
    ["p_query => 'dk0002'", ["DK-0002"]],
    ["p_query => '100%'", ["DK-0001"]],
    ["p_query => '%'", ["DK-0001"]],
    ["p_query => 'nothing'", []],
    ["p_category => 'home'", ["DK-0002"]],
    ["p_retailer => 'flipkart'", ["DK-0002"]],
    // Its only Amazon link isn't approved.
    ["p_retailer => 'amazon'", []],
    ["p_featured_only => true", ["DK-0001"]],
    ["p_query => 'bottle', p_category => 'fashion'", []],
  ])("search %s", async (args, expected) => {
    expect(await search(args)).toEqual(expected);
  });

  it("the newest first, with the total for paging", async () => {
    const rows = await anonRows<Row>("select * from public.get_published_products(p_limit => 1)");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ product_code: "DK-0002", total_count: 2 });
  });

  it("only filters that lead somewhere", async () => {
    expect(await anonRows("select * from public.get_published_filters()")).toEqual([
      { categories: ["fashion", "home"], retailers: ["flipkart"] },
    ]);
  });

  it("nothing any more once the page is switched off", async () => {
    await set("enabled", "false");
    expect(await search()).toEqual([]);
    expect(await product("DK-0002")).toBeUndefined();
    await set("enabled", "true");
  });
});

describe("the admin overview", () => {
  it("counts products and approved programs", async () => {
    expect(await asAdmin(() => t.rows("select * from public.public_page_overview()"))).toEqual([
      {
        published_products: 2,
        products_without_link: 1,
        programs: [{ network: "earnkaro", retailer: "flipkart", links: 2 }],
      },
    ]);
  });

  it("is closed to visitors", async () => {
    await expect(anonRows("select * from public.public_page_overview()")).rejects.toThrow(
      /permission denied/,
    );
  });
});
