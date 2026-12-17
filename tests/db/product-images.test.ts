import { beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase } from "../support/pglite-supabase";

/**
 * Storage policies and integrity rules from the product_images migration.
 * storage.objects is emulated; inserts/deletes here are what Supabase Storage
 * runs (with the caller's role) when an upload URL is signed or a file removed.
 */
const ADMIN = "11111111-1111-4111-8111-111111111111";
const VIEWER = "22222222-2222-4222-8222-222222222222";

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>;
let t: TestDb;
let active: string; // DEV-0001 (published)
let draft: string; // DEV-0004 (inactive)

const asAdmin = <T>(fn: () => Promise<T>) => t.as("authenticated", ADMIN, fn);
const asViewer = <T>(fn: () => Promise<T>) => t.as("authenticated", VIEWER, fn);
const asAnon = <T>(fn: () => Promise<T>) => t.as("anon", null, fn);

async function reserve(productId: string, mime = "image/webp") {
  return asAdmin(async () => {
    const [row] = await t.rows<{ id: string; storage_path: string; uploaded_by: string }>(
      `insert into public.product_images (product_id, mime_type, rights_confirmed)
       values ('${productId}', '${mime}', true) returning id, storage_path, uploaded_by`,
    );
    return row!;
  });
}

const uploadObject = (name: string) =>
  t.db.query(`insert into storage.objects (bucket_id, name) values ('product-images', '${name}')`);

/** What the server does (service role) after verifying the bytes. */
const markReady = (id: string) =>
  t.as("service_role", null, () =>
    t.db.query(
      `update public.product_images set status = 'ready', size_bytes = 1000, width = 800, height = 600 where id = '${id}'`,
    ),
  );

const visibleObjects = async () =>
  (
    await t.rows<{ name: string }>(
      `select name from storage.objects where bucket_id = 'product-images' order by name`,
    )
  ).map((r) => r.name);

beforeAll(async () => {
  t = await createTestDatabase({ seed: true });
  await t.db.exec(`
    insert into auth.users (id, email) values ('${ADMIN}', 'admin@dealkhoj.test'), ('${VIEWER}', 'viewer@example.com');
    update public.profiles set role = 'admin' where id = '${ADMIN}';
  `);
  await t.switchPublicPageOn();
  const ids = await t.rows<{ id: string; product_code: string }>(
    `select id, product_code from public.products where product_code in ('DEV-0001', 'DEV-0004')`,
  );
  active = ids.find((r) => r.product_code === "DEV-0001")!.id;
  draft = ids.find((r) => r.product_code === "DEV-0004")!.id;
});

describe("bucket", () => {
  it("is private and accepts only JPEG, PNG and WebP up to 5 MB", async () => {
    const [bucket] = await t.rows<{
      public: boolean;
      file_size_limit: unknown;
      allowed_mime_types: string[];
    }>(
      `select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'product-images'`,
    );
    expect(bucket!.public).toBe(false);
    expect(Number(bucket!.file_size_limit)).toBe(5 * 1024 * 1024);
    expect(bucket!.allowed_mime_types).toEqual(["image/jpeg", "image/png", "image/webp"]);
  });
});

describe("reserving an upload", () => {
  it("derives a unique path from product, image id and type, and records the uploader", async () => {
    const a = await reserve(active, "image/png");
    const b = await reserve(active, "image/png");
    expect(a.storage_path).toBe(`products/${active}/${a.id}.png`);
    expect(a.storage_path).not.toBe(b.storage_path);
    expect(a.uploaded_by).toBe(ADMIN);
  });

  it("requires the rights confirmation", async () => {
    await asAdmin(async () => {
      await expect(
        t.db.query(
          `insert into public.product_images (product_id, mime_type, rights_confirmed) values ('${active}', 'image/png', false)`,
        ),
      ).rejects.toThrow(/product_images_rights_confirmed/);
    });
  });

  it("rejects other file types", async () => {
    await asAdmin(async () => {
      await expect(
        t.db.query(
          `insert into public.product_images (product_id, mime_type, rights_confirmed) values ('${active}', 'image/gif', true)`,
        ),
      ).rejects.toThrow(/product_images_mime_type_valid/);
    });
  });

  it("does not let the admin choose the status, path or uploader", async () => {
    await asAdmin(async () => {
      await expect(
        t.db.query(
          `insert into public.product_images (product_id, mime_type, rights_confirmed, status) values ('${active}', 'image/png', true, 'ready')`,
        ),
      ).rejects.toThrow(/permission denied/);
      await expect(
        t.db.query(
          `insert into public.product_images (product_id, mime_type, rights_confirmed, uploaded_by) values ('${active}', 'image/png', true, '${VIEWER}')`,
        ),
      ).rejects.toThrow(/permission denied/);
    });
  });

  it("is admin-only", async () => {
    await asViewer(async () => {
      await expect(
        t.db.query(
          `insert into public.product_images (product_id, mime_type, rights_confirmed) values ('${active}', 'image/png', true)`,
        ),
      ).rejects.toThrow(/row-level security/);
    });
  });
});

describe("uploading", () => {
  it("admins can upload only to a reserved (pending) name", async () => {
    const image = await reserve(active);
    await asAdmin(async () => {
      await expect(uploadObject(image.storage_path)).resolves.toBeDefined();
      await expect(uploadObject(`products/${active}/made-up.webp`)).rejects.toThrow(
        /row-level security/,
      );
    });
  });

  it("non-admins cannot upload even to a reserved name", async () => {
    const image = await reserve(active);
    await asViewer(async () => {
      await expect(uploadObject(image.storage_path)).rejects.toThrow(/row-level security/);
    });
    await asAnon(async () => {
      await expect(uploadObject(image.storage_path)).rejects.toThrow(/row-level security/);
    });
  });

  it("nobody can overwrite or move a file", async () => {
    await asAdmin(async () => {
      const result = await t.db.query(
        `update storage.objects set name = name || '.moved' where bucket_id = 'product-images'`,
      );
      expect(result.affectedRows).toBe(0);
    });
  });

  it("only the server can mark an image ready", async () => {
    const image = await reserve(active);
    await asAdmin(async () => {
      await expect(
        t.db.query(`update public.product_images set status = 'ready' where id = '${image.id}'`),
      ).rejects.toThrow(/permission denied/);
    });
    await markReady(image.id);
  });
});

describe("attaching and publishing", () => {
  let published: { id: string; storage_path: string };
  let draftImage: { id: string; storage_path: string };

  beforeAll(async () => {
    published = await reserve(active);
    draftImage = await reserve(draft);
    await asAdmin(async () => {
      await uploadObject(published.storage_path);
      await uploadObject(draftImage.storage_path);
    });
  });

  it("refuses an unverified image", async () => {
    await asAdmin(async () => {
      await expect(
        t.db.query(
          `update public.products set image_id = '${published.id}' where id = '${active}'`,
        ),
      ).rejects.toThrow(/not verified/);
    });
  });

  it("refuses another product's image", async () => {
    await markReady(published.id);
    await markReady(draftImage.id);
    await asAdmin(async () => {
      await expect(
        t.db.query(
          `update public.products set image_id = '${draftImage.id}' where id = '${active}'`,
        ),
      ).rejects.toThrow(/products_image_fkey/);
    });
  });

  it("exposes only images of active products to visitors", async () => {
    await asAdmin(async () => {
      await t.db.query(
        `update public.products set image_id = '${published.id}' where id = '${active}'`,
      );
      await t.db.query(
        `update public.products set image_id = '${draftImage.id}' where id = '${draft}'`,
      );
    });

    expect(await asAnon(visibleObjects)).toEqual([published.storage_path]);
    expect(await asViewer(visibleObjects)).toEqual([published.storage_path]);
    // Admins see everything, including pending and draft images.
    expect((await asAdmin(visibleObjects)).length).toBeGreaterThan(2);
  });

  it("returns the image path from the public catalogue", async () => {
    const [product] = await asAnon(() =>
      t.rows<{ image_path: string | null }>(
        `select image_path from public.get_published_product('DEV-0001')`,
      ),
    );
    expect(product!.image_path).toBe(published.storage_path);
  });

  it("hides the image again when the product is unpublished", async () => {
    await asAdmin(() =>
      t.db.query(`update public.products set is_active = false where id = '${active}'`),
    );
    expect(await asAnon(visibleObjects)).toEqual([]);
    await asAdmin(() =>
      t.db.query(`update public.products set is_active = true where id = '${active}'`),
    );
  });

  it("hides the image while the public page is off", async () => {
    const setPage = (on: boolean) =>
      t.db.query(`update public.settings set value = '${on}' where key = 'public_page.enabled'`);
    await setPage(false);
    expect(await asAnon(visibleObjects)).toEqual([]);
    await setPage(true);
    expect(await asAnon(visibleObjects)).toEqual([published.storage_path]);
  });

  it("anon cannot call the other private helpers", async () => {
    await asAnon(async () => {
      await expect(t.db.query(`select private.is_product_image_in_use('x')`)).rejects.toThrow(
        /permission denied/,
      );
      await expect(t.db.query(`select private.is_pending_product_image('x')`)).rejects.toThrow(
        /permission denied/,
      );
      await expect(t.db.query(`select * from public.product_images`)).rejects.toThrow(
        /permission denied/,
      );
    });
  });

  describe("deleting", () => {
    it("cannot delete the file or row of an image a product uses", async () => {
      await asAdmin(async () => {
        const files = await t.db.query(
          `delete from storage.objects where name in ('${published.storage_path}', '${draftImage.storage_path}')`,
        );
        expect(files.affectedRows).toBe(0);
        await expect(
          t.db.query(`delete from public.product_images where id = '${published.id}'`),
        ).rejects.toThrow(/products_image_fkey/);
      });
    });

    it("can delete once the product no longer uses it", async () => {
      await asAdmin(async () => {
        await t.db.query(`update public.products set image_id = null where id = '${draft}'`);
        await t.db.query(`delete from public.product_images where id = '${draftImage.id}'`);
        const files = await t.db.query(
          `delete from storage.objects where name = '${draftImage.storage_path}'`,
        );
        expect(files.affectedRows).toBe(1);
      });
    });

    it("non-admins cannot delete anything", async () => {
      await asViewer(async () => {
        const files = await t.db.query(
          `delete from storage.objects where bucket_id = 'product-images'`,
        );
        expect(files.affectedRows).toBe(0);
        const rows = await t.db.query(`delete from public.product_images`);
        expect(rows.affectedRows).toBe(0);
      });
    });
  });
});

describe("integrity", () => {
  it("a ready image cannot go back to pending or change product", async () => {
    const image = await reserve(active);
    await markReady(image.id);
    await t.as("service_role", null, async () => {
      await expect(
        t.db.query(`update public.product_images set status = 'pending' where id = '${image.id}'`),
      ).rejects.toThrow(/cannot return to pending/);
      await expect(
        t.db.query(
          `update public.product_images set product_id = '${draft}' where id = '${image.id}'`,
        ),
      ).rejects.toThrow(/immutable/);
    });
  });

  it("deleting a product removes its image rows (files are swept by the cleanup job)", async () => {
    const [product] = await asAdmin(() =>
      t.rows<{ id: string }>(
        `insert into public.products (product_code, name, slug) values ('IMG-DEL', 'Del', 'img-del') returning id`,
      ),
    );
    const image = await reserve(product!.id);
    await markReady(image.id);
    await asAdmin(async () => {
      await t.db.query(
        `update public.products set image_id = '${image.id}' where id = '${product!.id}'`,
      );
      await t.db.query(`delete from public.products where id = '${product!.id}'`);
    });
    expect(
      await t.rows(`select 1 from public.product_images where id = '${image.id}'`),
    ).toHaveLength(0);
  });
});

describe("find_orphaned_product_images", () => {
  it("is service-role only", async () => {
    await asAdmin(async () => {
      await expect(
        t.db.query(`select * from public.find_orphaned_product_images()`),
      ).rejects.toThrow(/permission denied/);
    });
  });

  it("finds expired pending rows, unattached ready rows and files without rows", async () => {
    const pending = await reserve(draft);
    const unattached = await reserve(draft);
    await markReady(unattached.id);
    const [attached] = await t.rows<{ storage_path: string }>(
      `select i.storage_path from public.product_images i join public.products p on p.image_id = i.id limit 1`,
    );
    await t.db.exec(`
      insert into storage.objects (bucket_id, name, created_at)
        values ('product-images', 'products/${draft}/stray.webp', now() - interval '2 days');
      -- Backdate (as superuser, bypassing the immutability guard) to simulate age.
      alter table public.product_images disable trigger guard_product_image_update;
      update public.product_images set created_at = now() - interval '2 days';
      alter table public.product_images enable trigger guard_product_image_update;
    `);

    const found = await t.as("service_role", null, () =>
      t.rows<{ storage_path: string; reason: string }>(
        `select storage_path, reason from public.find_orphaned_product_images(interval '1 day')`,
      ),
    );
    const byPath = new Map(found.map((r) => [r.storage_path, r.reason]));
    expect(byPath.get(pending.storage_path)).toBe("pending_expired");
    expect(byPath.get(unattached.storage_path)).toBe("unattached");
    expect(byPath.get(`products/${draft}/stray.webp`)).toBe("missing_row");
    expect(byPath.has(attached!.storage_path)).toBe(false);
  });

  it("ignores anything younger than the grace period", async () => {
    const fresh = await reserve(draft);
    const found = await t.as("service_role", null, () =>
      t.rows<{ storage_path: string }>(
        `select storage_path from public.find_orphaned_product_images(interval '1 day')`,
      ),
    );
    expect(found.map((r) => r.storage_path)).not.toContain(fresh.storage_path);
  });
});
