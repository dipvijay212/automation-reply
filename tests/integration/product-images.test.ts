import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeClient } from "../support/fake-supabase-db";
import { jpeg, png } from "../support/image-bytes";

/**
 * Product image service, the public media route and the cleanup route, with
 * Supabase replaced by a chainable fake that records every query.
 */

type FakeClient = ReturnType<typeof createFakeClient>;
const mocks = vi.hoisted(() => ({
  user: null as unknown,
  admin: null as unknown,
  anon: null as unknown,
}));

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => mocks.user }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => mocks.admin }));
vi.mock("@/lib/supabase/public", () => ({ createPublicClient: () => mocks.anon }));
vi.mock("next/server", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  connection: async () => undefined,
}));

const service = await import("@/services/product-images.service");
const { GET: media } = await import("@/app/media/product-images/[...path]/route");
const cleanupRoute = await import("@/app/api/cron/product-images-cleanup/route");

const PRODUCT = "6f1c1f0e-9a51-4f7b-8b3a-1e2d3c4b5a69";
const NEW_IMAGE = "0b8e2c1d-4f3a-4b5c-9d6e-7f8091a2b3c4";
const OLD_IMAGE = "aaaaaaaa-4f3a-4b5c-9d6e-7f8091a2b3c4";
const newPath = `products/${PRODUCT}/${NEW_IMAGE}.png`;
const oldPath = `products/${PRODUCT}/${OLD_IMAGE}.webp`;

const pendingRow = {
  id: NEW_IMAGE,
  product_id: PRODUCT,
  storage_path: newPath,
  mime_type: "image/png",
  status: "pending",
  size_bytes: null,
  width: null,
  height: null,
  created_at: "2026-12-17T00:00:00Z",
};

function setup(options: { bytes?: Uint8Array | null; previousImage?: string | null } = {}) {
  const user = createFakeClient((q) => {
    if (q.table === "product_images" && q.op === "select" && q.filters.id === NEW_IMAGE) {
      return { data: { ...pendingRow } };
    }
    if (q.table === "product_images" && q.op === "select" && q.filters.id === OLD_IMAGE) {
      return { data: { id: OLD_IMAGE, storage_path: oldPath } };
    }
    if (q.table === "products" && q.op === "select") {
      return { data: { image_id: options.previousImage ?? null } };
    }
    return { data: [] };
  });
  const bytes = options.bytes === undefined ? png(800, 600) : options.bytes;
  user.bucket.download.mockResolvedValue(
    bytes
      ? { data: new Blob([bytes as BlobPart]), error: null }
      : { data: null, error: { status: 400 } },
  );
  const admin = createFakeClient((q) =>
    q.op === "update" ? { data: { ...pendingRow, ...(q.payload as object) } } : { data: [] },
  );
  mocks.user = user;
  mocks.admin = admin;
  return { user, admin };
}

const deletes = (client: FakeClient) =>
  client.queries.filter((q) => q.op === "delete").map((q) => q.filters.id);

describe("finalizeProductImageUpload", () => {
  it("verifies the stored bytes, marks the image ready and attaches it", async () => {
    const { user, admin } = setup();
    const result = await service.finalizeProductImageUpload(NEW_IMAGE);

    expect(result).toMatchObject({ ok: true, data: { id: NEW_IMAGE, width: 800, height: 600 } });
    const ready = admin.queries.find((q) => q.op === "update")!;
    expect(ready.payload).toMatchObject({ status: "ready", width: 800, height: 600 });
    expect(ready.filters).toMatchObject({ id: NEW_IMAGE, status: "pending" });
    const attach = user.queries.find((q) => q.table === "products" && q.op === "update")!;
    expect(attach.payload).toEqual({ image_id: NEW_IMAGE });
    expect(deletes(user)).toEqual([]);
  });

  it("replaces: deletes the previous image row, then its file", async () => {
    const { user } = setup({ previousImage: OLD_IMAGE });
    expect((await service.finalizeProductImageUpload(NEW_IMAGE)).ok).toBe(true);
    expect(deletes(user)).toEqual([OLD_IMAGE]);
    expect(user.bucket.remove).toHaveBeenCalledWith([oldPath]);
  });

  it("rejects bytes that don't match the declared type and discards the upload", async () => {
    const { user, admin } = setup({ bytes: jpeg(800, 600) });
    const result = await service.finalizeProductImageUpload(NEW_IMAGE);

    expect(result).toEqual({ ok: false, error: "The file's contents don't match its type." });
    expect(admin.queries).toHaveLength(0);
    expect(deletes(user)).toEqual([NEW_IMAGE]);
    expect(user.bucket.remove).toHaveBeenCalledWith([newPath]);
  });

  it("rejects files that aren't images", async () => {
    setup({ bytes: new TextEncoder().encode("<html><script>alert(1)</script></html>") });
    expect(await service.finalizeProductImageUpload(NEW_IMAGE)).toEqual({
      ok: false,
      error: "This file is not a valid JPG, PNG or WebP image.",
    });
  });

  it("rejects files over the size limit", async () => {
    setup({ bytes: png(800, 600, 5 * 1024 * 1024 + 1) });
    expect(await service.finalizeProductImageUpload(NEW_IMAGE)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/at most 5 MB/),
    });
  });

  it("rejects absurd dimensions (decompression bombs)", async () => {
    setup({ bytes: png(20000, 20000) });
    expect((await service.finalizeProductImageUpload(NEW_IMAGE)).ok).toBe(false);
  });

  it("cleans up when the upload never reached storage", async () => {
    const { user } = setup({ bytes: null });
    expect(await service.finalizeProductImageUpload(NEW_IMAGE)).toEqual({
      ok: false,
      error: "The upload didn't complete. Try again.",
    });
    expect(deletes(user)).toEqual([NEW_IMAGE]);
  });
});

describe("createProductImageUpload", () => {
  const input = {
    productId: PRODUCT,
    mimeType: "image/png",
    sizeBytes: 1000,
    rightsConfirmed: true,
  };

  function setupReserve(options: { pending?: number } = {}) {
    const user = createFakeClient((q) => {
      if (q.table === "products") return { data: { id: PRODUCT } };
      if (q.op === "insert") return { data: { id: NEW_IMAGE, storage_path: newPath } };
      return { data: null, count: options.pending ?? 0 };
    });
    mocks.user = user;
    return user;
  }

  it("reserves a row and returns a signed upload URL for its path", async () => {
    const user = setupReserve();
    const result = await service.createProductImageUpload(input);
    expect(result).toEqual({
      ok: true,
      data: {
        imageId: NEW_IMAGE,
        productId: PRODUCT,
        signedUrl: `https://upload.test/${newPath}?token=t`,
      },
    });
    expect(user.queries.find((q) => q.op === "insert")!.payload).toEqual({
      product_id: PRODUCT,
      mime_type: "image/png",
      rights_confirmed: true,
    });
  });

  it("refuses without the rights confirmation, before touching the database", async () => {
    const user = setupReserve();
    const result = await service.createProductImageUpload({ ...input, rightsConfirmed: false });
    expect(result.ok).toBe(false);
    expect(user.queries).toHaveLength(0);
  });

  it("limits unfinished uploads per product", async () => {
    setupReserve({ pending: 5 });
    expect(await service.createProductImageUpload(input)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/Too many unfinished uploads/),
    });
  });

  it("releases the reservation if the upload URL can't be created", async () => {
    const user = setupReserve();
    user.bucket.createSignedUploadUrl.mockResolvedValueOnce({
      data: null as never,
      error: { message: "denied" } as never,
    });
    expect((await service.createProductImageUpload(input)).ok).toBe(false);
    expect(deletes(user)).toEqual([NEW_IMAGE]);
  });
});

describe("removeProductImage", () => {
  it("detaches first, then deletes the row and the file", async () => {
    const user = createFakeClient((q) => {
      if (q.table === "products" && q.op === "select") return { data: { image_id: OLD_IMAGE } };
      if (q.table === "product_images" && q.op === "select") {
        return { data: { id: OLD_IMAGE, storage_path: oldPath } };
      }
      return { data: [] };
    });
    mocks.user = user;

    expect(await service.removeProductImage(PRODUCT)).toMatchObject({ ok: true });
    const writes = user.queries.filter((q) => q.op !== "select");
    expect(writes.map((q) => [q.table, q.op])).toEqual([
      ["products", "update"],
      ["product_images", "delete"],
    ]);
    expect(writes[0]!.payload).toEqual({ image_id: null });
    expect(user.bucket.remove).toHaveBeenCalledWith([oldPath]);
  });
});

describe("GET /media/product-images/[...path]", () => {
  const call = (path: string) =>
    media(new NextRequest(`https://dealkhoj.test/media/product-images/${path}`), {
      params: Promise.resolve({ path: path.split("/") }),
    });

  beforeEach(() => {
    mocks.anon = createFakeClient(() => ({}));
  });

  it("serves a published image with its type and a short public cache", async () => {
    (mocks.anon as FakeClient).bucket.download.mockResolvedValueOnce({
      data: new Blob([png(10, 10) as BlobPart]),
      error: null,
    });
    const response = await call(newPath);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("cache-control")).toMatch(/public, max-age=300/);
    expect((mocks.anon as FakeClient).bucket.download).toHaveBeenCalledWith(newPath);
  });

  it("404s when the storage policy denies it (draft, replaced or pending image)", async () => {
    expect((await call(newPath)).status).toBe(404);
  });

  it("404s on malformed paths without contacting storage", async () => {
    expect((await call(`products/${PRODUCT}/../../secret.png`)).status).toBe(404);
    expect((mocks.anon as FakeClient).bucket.download).not.toHaveBeenCalled();
  });

  it("returns 503 (not cached) when storage is down", async () => {
    (mocks.anon as FakeClient).bucket.download.mockResolvedValueOnce({
      data: null,
      error: { status: 502 },
    });
    const response = await call(newPath);
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});

describe("/api/cron/product-images-cleanup", () => {
  const call = (authorization?: string) =>
    cleanupRoute.POST(
      new NextRequest("https://dealkhoj.test/api/cron/product-images-cleanup", {
        method: "POST",
        headers: authorization ? { authorization } : {},
      }),
    );

  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", "cron-secret");
  });

  it("requires the cron secret", async () => {
    mocks.admin = createFakeClient(() => ({}));
    expect((await call()).status).toBe(401);
    expect((await call("Bearer wrong")).status).toBe(401);
    expect((mocks.admin as FakeClient).rpc).not.toHaveBeenCalled();
  });

  it("deletes orphan rows, then their files and stray files", async () => {
    const admin = createFakeClient(() => ({ data: [] }));
    admin.rpc.mockResolvedValueOnce({
      data: [
        { storage_path: newPath, image_id: NEW_IMAGE, reason: "pending_expired" },
        { storage_path: `products/${PRODUCT}/stray.webp`, image_id: null, reason: "missing_row" },
      ],
      error: null,
    });
    mocks.admin = admin;

    const response = await call("Bearer cron-secret");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      data: { found: 2, rowsDeleted: 1, filesDeleted: 2, failures: 0 },
    });
    expect(admin.rpc).toHaveBeenCalledWith("find_orphaned_product_images", {
      p_grace: "24 hours",
      p_limit: 500,
    });
    expect(admin.bucket.remove).toHaveBeenCalledWith([newPath, `products/${PRODUCT}/stray.webp`]);
  });

  it("keeps the file when its row can't be deleted (a product started using it)", async () => {
    const admin = createFakeClient((q) =>
      q.op === "delete" ? { error: { code: "23503" } } : { data: [] },
    );
    admin.rpc.mockResolvedValueOnce({
      data: [{ storage_path: newPath, image_id: NEW_IMAGE, reason: "unattached" }],
      error: null,
    });
    mocks.admin = admin;

    const body = await (await call("Bearer cron-secret")).json();
    expect(body.data).toMatchObject({ rowsDeleted: 0, filesDeleted: 0, failures: 1 });
    expect(admin.bucket.remove).not.toHaveBeenCalled();
  });
});
