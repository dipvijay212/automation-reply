import { beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase } from "../support/pglite-supabase";

/** Product codes, lifecycle flags and the admin product functions. */
const ADMIN = "11111111-1111-4111-8111-111111111111";
const VIEWER = "22222222-2222-4222-8222-222222222222";

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>;
let t: TestDb;

const asAdmin = <T>(fn: () => Promise<T>) => t.as("authenticated", ADMIN, fn);

async function createProduct(slug: string) {
  const [row] = await asAdmin(() =>
    t.rows<{ id: string; product_code: string }>(
      `insert into public.products (name, slug) values ('${slug}', '${slug}') returning id, product_code`,
    ),
  );
  return row!;
}

const idOf = async (code: string) =>
  (
    await t.rows<{ id: string }>(`select id from public.products where product_code = '${code}'`)
  )[0]!.id;

beforeAll(async () => {
  t = await createTestDatabase({ seed: true });
  await t.db.exec(`
    insert into auth.users (id, email) values ('${ADMIN}', 'admin@dealkhoj.test'), ('${VIEWER}', 'viewer@example.com');
    update public.profiles set role = 'admin' where id = '${ADMIN}';
  `);
  await t.switchPublicPageOn();
});

describe("product codes", () => {
  it("are generated in sequence as DK-0001, DK-0002, …", async () => {
    const a = await createProduct("code-a");
    const b = await createProduct("code-b");
    expect(a.product_code).toMatch(/^DK-\d{4}$/);
    expect(Number(b.product_code.slice(3))).toBe(Number(a.product_code.slice(3)) + 1);
  });

  it("ignore a code supplied through the API", async () => {
    const [row] = await asAdmin(() =>
      t.rows<{ product_code: string }>(
        `insert into public.products (product_code, name, slug) values ('HACK-1', 'x', 'code-hack') returning product_code`,
      ),
    );
    expect(row!.product_code).toMatch(/^DK-\d{4}$/);
  });

  it("skip codes already taken by explicitly inserted rows", async () => {
    const next = await createProduct("code-probe");
    const n = Number(next.product_code.slice(3));
    const taken = `DK-${String(n + 1).padStart(4, "0")}`;
    // Trusted SQL (seed/migration, no JWT) may set a code explicitly.
    await t.db.exec(
      `insert into public.products (product_code, name, slug) values ('${taken}', 'manual', 'code-manual')`,
    );
    const after = await createProduct("code-after");
    expect(after.product_code).toBe(`DK-${String(n + 2).padStart(4, "0")}`);
  });

  it("never change", async () => {
    const product = await createProduct("code-fixed");
    await asAdmin(async () => {
      await expect(
        t.db.query(
          `update public.products set product_code = 'DK-9999' where id = '${product.id}'`,
        ),
      ).rejects.toThrow(/cannot be changed/);
    });
  });

  it("keep growing past 9999 without truncation", async () => {
    await t.db.exec(`select setval('private.product_code_seq', 9999, false)`);
    const a = await createProduct("code-9999");
    const b = await createProduct("code-10000");
    expect([a.product_code, b.product_code]).toEqual(["DK-9999", "DK-10000"]);
  });
});

describe("visibility", () => {
  it("is public only when active, published and not archived", async () => {
    const product = await createProduct("vis-a");
    const isPublic = async () =>
      (
        await t.rows<{ is_public: boolean }>(
          `select is_public from public.products where id = '${product.id}'`,
        )
      )[0]!.is_public;

    expect(await isPublic()).toBe(false);
    await asAdmin(() =>
      t.db.query(`update public.products set is_active = true where id = '${product.id}'`),
    );
    expect(await isPublic()).toBe(false); // active but not published
    await asAdmin(() =>
      t.db.query(`update public.products set is_published = true where id = '${product.id}'`),
    );
    expect(await isPublic()).toBe(true);
  });

  it("keeps the seeded published products public", async () => {
    const rows = await t.as("anon", null, () =>
      t.rows<{ product_code: string }>(`select product_code from public.get_published_products()`),
    );
    expect(rows.map((r) => r.product_code)).toEqual(
      expect.arrayContaining(["DEV-0001", "DEV-0002", "DEV-0003"]),
    );
  });

  it("requires a verification date for a price", async () => {
    await asAdmin(async () => {
      await expect(
        t.db.query(
          `insert into public.products (name, slug, display_price) values ('p', 'price-no-date', 100)`,
        ),
      ).rejects.toThrow(/products_price_verified_when_priced/);
    });
  });

  it("an archived product cannot be published", async () => {
    const product = await createProduct("vis-archived");
    await asAdmin(async () => {
      await t.db.query(`select public.archive_product('${product.id}')`);
      await expect(
        t.db.query(`update public.products set is_published = true where id = '${product.id}'`),
      ).rejects.toThrow(/products_archived_not_published/);
    });
  });
});

describe("search_products", () => {
  type Row = { product_code: string; total_count: number; retailers: string[] };
  const search = (args: string) =>
    asAdmin(() => t.rows<Row>(`select * from public.search_products(${args})`));

  it("searches name and code, case-insensitively, treating % and _ literally", async () => {
    expect((await search(`p_query => 'earbuds'`)).map((r) => r.product_code)).toEqual(["DEV-0001"]);
    expect((await search(`p_query => 'dev-0002'`)).map((r) => r.product_code)).toEqual([
      "DEV-0002",
    ]);
    expect(await search(`p_query => '%'`)).toEqual([]);
  });

  it("filters by category, retailer, status and price", async () => {
    const codes = async (args: string) => (await search(args)).map((r) => r.product_code).sort();
    expect(await codes(`p_category => 'home'`)).toEqual(["DEV-0002"]);
    expect(await codes(`p_retailer => 'amazon'`)).toEqual(["DEV-0001", "DEV-0002"]);
    expect(await codes(`p_status => 'public', p_query => 'DEV-'`)).toEqual([
      "DEV-0001",
      "DEV-0002",
      "DEV-0003",
    ]);
    expect(await codes(`p_status => 'inactive', p_query => 'DEV-'`)).toEqual(["DEV-0004"]);
    expect(await codes(`p_min_price => 1000, p_max_price => 1500`)).toEqual(["DEV-0001"]);
  });

  it("hides archived products unless asked", async () => {
    const all = await search(`p_status => 'archived'`);
    expect(all.length).toBeGreaterThan(0);
    const codes = new Set(all.map((r) => r.product_code));
    expect((await search(`p_limit => 100`)).some((r) => codes.has(r.product_code))).toBe(false);
  });

  it("sorts and paginates with a total count", async () => {
    const page1 = await search(`p_query => 'DEV-', p_sort => 'price_desc', p_limit => 2`);
    const page2 = await search(
      `p_query => 'DEV-', p_sort => 'price_desc', p_limit => 2, p_offset => 2`,
    );
    expect(page1.map((r) => r.product_code)).toEqual(["DEV-0003", "DEV-0001"]);
    expect(page2.map((r) => r.product_code)).toEqual(["DEV-0004", "DEV-0002"]);
    expect(Number(page1[0]!.total_count)).toBe(4);
  });

  it("lists each product's retailers", async () => {
    const [row] = await search(`p_query => 'DEV-0001'`);
    expect(row!.retailers).toEqual(["amazon", "flipkart"]);
  });

  it("returns nothing to non-admins and is not callable anonymously", async () => {
    expect(
      await t.as("authenticated", VIEWER, () => t.rows(`select * from public.search_products()`)),
    ).toEqual([]);
    await t.as("anon", null, async () => {
      await expect(t.db.query(`select * from public.search_products()`)).rejects.toThrow(
        /permission denied/,
      );
      await expect(t.db.query(`select public.delete_product(gen_random_uuid())`)).rejects.toThrow(
        /permission denied/,
      );
    });
  });
});

describe("duplicate_product", () => {
  it("creates an inactive, unpublished copy with a new code, unique slug and its links", async () => {
    const source = await idOf("DEV-0001");
    const copy = async () =>
      (
        await asAdmin(() =>
          t.rows<{ id: string }>(`select public.duplicate_product('${source}') as id`),
        )
      )[0]!.id;
    const first = await copy();
    const second = await copy();

    const [a] = await t.rows<Record<string, unknown>>(
      `select * from public.products where id = '${first}'`,
    );
    const [b] = await t.rows<{ slug: string }>(
      `select slug from public.products where id = '${second}'`,
    );
    expect(a).toMatchObject({
      name: "Copy of [DEV] Wireless Earbuds",
      slug: "dev-wireless-earbuds-copy",
      is_active: false,
      is_published: false,
      is_featured: false,
    });
    expect(a!.product_code).toMatch(/^DK-/);
    expect(b!.slug).toBe("dev-wireless-earbuds-copy-2");
    const links = await t.rows(
      `select 1 from public.affiliate_links where product_id = '${first}'`,
    );
    expect(links).toHaveLength(2);
  });

  it("is admin-only", async () => {
    const source = await idOf("DEV-0001");
    await t.as("authenticated", VIEWER, async () => {
      await expect(t.db.query(`select public.duplicate_product('${source}')`)).rejects.toThrow(
        /product not found/,
      );
    });
  });
});

describe("archive, restore and delete", () => {
  it("archives (hiding and deactivating), optionally pausing automations", async () => {
    const id = await idOf("DEV-0001");
    await t.db.exec(`update public.automations set is_enabled = true where product_id = '${id}'`);

    const [result] = await asAdmin(() =>
      t.rows<{ paused: number }>(`select public.archive_product('${id}', true) as paused`),
    );
    expect(result!.paused).toBe(1);
    const [product] = await t.rows(
      `select is_active, is_published, is_public, archived_by from public.products where id = '${id}'`,
    );
    expect(product).toEqual({
      is_active: false,
      is_published: false,
      is_public: false,
      archived_by: ADMIN,
    });
    const enabled = await t.rows(
      `select 1 from public.automations where product_id = '${id}' and is_enabled`,
    );
    expect(enabled).toHaveLength(0);
  });

  it("restores as inactive and unpublished", async () => {
    const id = await idOf("DEV-0001");
    await asAdmin(() => t.db.query(`select public.restore_product('${id}')`));
    const [product] = await t.rows(
      `select archived_at, is_active, is_published from public.products where id = '${id}'`,
    );
    expect(product).toEqual({ archived_at: null, is_active: false, is_published: false });
  });

  it("refuses to delete a product that isn't archived", async () => {
    const product = await createProduct("del-live");
    await asAdmin(async () => {
      await expect(
        t.db.query(`select public.delete_product('${product.id}')`),
      ).rejects.toMatchObject({ code: "DK001" });
    });
  });

  it("refuses to delete a product an automation uses", async () => {
    const id = await idOf("DEV-0001");
    await asAdmin(async () => {
      await t.db.query(`select public.archive_product('${id}')`);
      await expect(t.db.query(`select public.delete_product('${id}')`)).rejects.toMatchObject({
        code: "DK002",
      });
    });
  });

  it("refuses to delete a product with click history", async () => {
    const id = await idOf("DEV-0002");
    await t.db.exec(`
      insert into public.analytics_counts (hour, metric, subject_id, n)
      values (private.ist_hour(now()), 'list_click', '${id}', 1);
    `);
    await asAdmin(async () => {
      await t.db.query(`select public.archive_product('${id}')`);
      await expect(t.db.query(`select public.delete_product('${id}')`)).rejects.toMatchObject({
        code: "DK003",
      });
    });
  });

  it("deletes an archived, unused product with its links and returns its image paths", async () => {
    const id = await idOf("DEV-0004");
    const [image] = await asAdmin(() =>
      t.rows<{ storage_path: string }>(
        `insert into public.product_images (product_id, mime_type, rights_confirmed)
         values ('${id}', 'image/png', true) returning storage_path`,
      ),
    );
    const [result] = await asAdmin(async () => {
      await t.db.query(`select public.archive_product('${id}')`);
      return t.rows<{ paths: string[] }>(`select public.delete_product('${id}') as paths`);
    });
    expect(result!.paths).toEqual([image!.storage_path]);
    expect(await t.rows(`select 1 from public.products where id = '${id}'`)).toHaveLength(0);
  });
});
