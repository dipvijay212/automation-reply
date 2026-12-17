import { beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase } from "../support/pglite-supabase";

const ADMIN = "11111111-1111-4111-8111-111111111111";
const VIEWER = "22222222-2222-4222-8222-222222222222";

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>;
let t: TestDb;

const PRIVATE_TABLES = [
  "profiles",
  "products",
  "affiliate_links",
  "instagram_accounts",
  "instagram_reels",
  "automations",
  "webhook_events",
  "message_queue",
  "message_logs",
  "edge_function_calls",
  "analytics_counts",
  "affiliate_earnings",
  "settings",
  "audit_logs",
];

beforeAll(async () => {
  t = await createTestDatabase({ seed: true });
  await t.db.exec(`
    insert into auth.users (id, email) values ('${ADMIN}', 'Admin@DealKhoj.test'), ('${VIEWER}', 'viewer@example.com');
    update public.profiles set role = 'admin' where id = '${ADMIN}';  -- the documented manual provisioning step
  `);
  await t.switchPublicPageOn();
});

describe("admin provisioning", () => {
  it("creates a viewer profile automatically for every new auth user", async () => {
    await t.db.exec(`insert into auth.users (id, email, raw_user_meta_data)
      values ('33333333-3333-4333-8333-333333333333', 'new@example.com', '{"role":"admin"}')`);
    const [profile] = await t.rows<{ role: string; email: string }>(
      `select role, email from public.profiles where id = '33333333-3333-4333-8333-333333333333'`,
    );
    // user_metadata is user-controlled and must never grant a role.
    expect(profile).toEqual({ role: "viewer", email: "new@example.com" });
  });

  it("is_admin() is true only for the promoted profile", async () => {
    const check = (sub: string) =>
      t.as("authenticated", sub, () => t.rows<{ v: boolean }>("select private.is_admin() as v"));
    expect((await check(ADMIN))[0]!.v).toBe(true);
    expect((await check(VIEWER))[0]!.v).toBe(false);
  });
});

describe("role escalation is impossible for ordinary users", () => {
  const asViewer = <T>(fn: () => Promise<T>) => t.as("authenticated", VIEWER, fn);

  it("cannot update their own role", async () => {
    await asViewer(async () => {
      await expect(
        t.db.query(`update public.profiles set role = 'admin' where id = '${VIEWER}'`),
      ).rejects.toThrow(/permission denied/);
    });
  });

  it("cannot insert a profile with the admin role", async () => {
    await asViewer(async () => {
      await expect(
        t.db.query(
          `insert into public.profiles (id, email, role) values ('${VIEWER}', 'x@x.co', 'admin')`,
        ),
      ).rejects.toThrow(/permission denied/);
    });
  });

  it("cannot edit another user's profile", async () => {
    await asViewer(async () => {
      const result = await t.db.query(
        `update public.profiles set full_name = 'pwned' where id = '${ADMIN}'`,
      );
      expect(result.affectedRows).toBe(0);
    });
  });

  it("cannot delete profiles", async () => {
    await asViewer(async () => {
      await expect(
        t.db.query(`delete from public.profiles where id = '${VIEWER}'`),
      ).rejects.toThrow(/permission denied/);
    });
  });

  it("even the admin cannot change roles through the API", async () => {
    await t.as("authenticated", ADMIN, async () => {
      await expect(
        t.db.query(`update public.profiles set role = 'admin' where id = '${VIEWER}'`),
      ).rejects.toThrow(/permission denied/);
    });
  });

  it("can still edit their own name", async () => {
    await asViewer(() =>
      t.db.query(`update public.profiles set full_name = 'Viewer' where id = '${VIEWER}'`),
    );
    expect(
      (
        await t.rows<{ full_name: string }>(
          `select full_name from public.profiles where id = '${VIEWER}'`,
        )
      )[0]!.full_name,
    ).toBe("Viewer");
  });
});

describe("anonymous visitors", () => {
  it.each(PRIVATE_TABLES)("cannot read public.%s", async (table) => {
    await t.as("anon", null, async () => {
      await expect(t.db.query(`select * from public.${table}`)).rejects.toThrow(
        /permission denied/,
      );
    });
  });

  it("cannot call private helpers or the queue worker", async () => {
    await t.as("anon", null, async () => {
      await expect(t.db.query("select private.is_admin()")).rejects.toThrow(/permission denied/);
      await expect(t.db.query("select * from public.claim_message_jobs()")).rejects.toThrow(
        /permission denied/,
      );
      await expect(t.db.query("select * from private.instagram_tokens")).rejects.toThrow(
        /permission denied/,
      );
    });
  });

  it("can only read published products through the public function", async () => {
    const products = await t.as("anon", null, () =>
      t.rows<{ product_code: string; links: object[] }>(
        "select * from public.get_published_products()",
      ),
    );
    expect(products.map((p) => p.product_code).sort()).toEqual([
      "DEV-0001",
      "DEV-0002",
      "DEV-0003",
    ]);
    expect(JSON.stringify(products)).not.toMatch(/commission|original_url|notes|"id"/);
  });
});

describe("signed-in non-admin", () => {
  it.each(PRIVATE_TABLES.filter((t) => t !== "profiles"))("sees no rows in %s", async (table) => {
    const result = await t.as("authenticated", VIEWER, () =>
      t.rows(`select * from public.${table}`).catch((e: Error) => e),
    );
    // Either denied outright or filtered to nothing by RLS.
    if (result instanceof Error) expect(result.message).toMatch(/permission denied/);
    else expect(result).toHaveLength(0);
  });

  it("cannot write private data", async () => {
    await t.as("authenticated", VIEWER, async () => {
      await expect(
        t.db.query(
          `insert into public.products (product_code, name, slug) values ('X-1', 'x', 'x-1')`,
        ),
      ).rejects.toThrow(/row-level security/);
      await expect(
        t.db.query(`update public.settings set value = 'true' where key = 'automations.enabled'`),
      ).resolves.toMatchObject({ affectedRows: 0 });
      await expect(
        t.db.query(
          `insert into storage.objects (bucket_id, name) values ('product-images', 'x.png')`,
        ),
      ).rejects.toThrow(/row-level security/);
    });
  });
});

describe("admin", () => {
  it("can read and manage private data", async () => {
    await t.as("authenticated", ADMIN, async () => {
      expect((await t.rows("select * from public.products")).length).toBeGreaterThanOrEqual(4);
      await t.db.query(
        `insert into public.products (name, slug) values ('Admin test', 'admin-test')`,
      );
      // Uploads need a reserved name (pending product_images row): see product-images.test.ts.
      await expect(
        t.db.query(
          `insert into storage.objects (bucket_id, name) values ('product-images', 'ok.webp')`,
        ),
      ).rejects.toThrow(/row-level security/);
    });
  });

  it("still cannot read tokens or forge audit logs", async () => {
    await t.as("authenticated", ADMIN, async () => {
      await expect(t.db.query("select * from private.instagram_tokens")).rejects.toThrow(
        /permission denied/,
      );
      await expect(
        t.db.query(`insert into public.audit_logs (action) values ('fake.entry')`),
      ).rejects.toThrow(/permission denied/);
    });
  });

  it("is recorded in the audit log", async () => {
    const entries = await t.rows<{ actor_id: string; actor_type: string }>(
      `select actor_id, actor_type from public.audit_logs where table_name = 'products' and new_data->>'slug' = 'admin-test'`,
    );
    expect(entries).toEqual([{ actor_id: ADMIN, actor_type: "admin" }]);
  });
});
