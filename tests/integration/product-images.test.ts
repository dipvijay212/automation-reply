import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeClient } from "../support/fake-supabase-db";
import { jpeg, png } from "../support/image-bytes";

/**
 * Product image service (Cloudinary-backed), the public media route and the
 * cleanup route, with Supabase and Cloudinary replaced by mocks.
 */

type FakeClient = ReturnType<typeof createFakeClient>;
const mocks = vi.hoisted(() => ({
  user: null as unknown,
  admin: null as unknown,
  anon: null as unknown,
  cloudinary: {
    isCloudinaryConfigured: vi.fn(() => true),
    createCloudinaryUploadTicket: vi.fn(),
    createCloudinarySignedDeliveryUrl: vi.fn(),
    downloadCloudinaryImage: vi.fn(),
    deleteCloudinaryImage: vi.fn(),
    deleteCloudinaryImages: vi.fn(),
  },
}));

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => mocks.user }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => mocks.admin }));
vi.mock("@/lib/supabase/public", () => ({ createPublicClient: () => mocks.anon }));
vi.mock("@/lib/cloudinary/server", () => mocks.cloudinary);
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

beforeEach(() => {
  vi.clearAllMocks();
  mocks.cloudinary.isCloudinaryConfigured.mockReturnValue(true);
  mocks.cloudinary.createCloudinarySignedDeliveryUrl.mockImplementation(
    (path: string) => `https://res.cloudinary.com/demo/image/authenticated/s--sig12345--/${path}`,
  );
  mocks.cloudinary.createCloudinaryUploadTicket.mockImplementation((path: string) => ({
    uploadUrl: "https://api.cloudinary.com/v1_1/demo/image/upload",
    fields: {
      api_key: "key",
      timestamp: "1700000000",
      signature: "abc",
      public_id: path.replace(/\.[^.]+$/, ""),
      type: "authenticated",
      overwrite: "false",
      allowed_formats: "jpg,png,webp",
    },
  }));
  mocks.cloudinary.deleteCloudinaryImage.mockResolvedValue({ ok: true });
  mocks.cloudinary.deleteCloudinaryImages.mockImplementation(async (paths: string[]) => ({
    deleted: paths.length,
    errors: [],
  }));
});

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
  mocks.cloudinary.downloadCloudinaryImage.mockResolvedValue(
    bytes
      ? { ok: true, bytes, contentType: "image/png" }
      : { ok: false, status: 404 },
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

    expect(result).toMatchObject({
      ok: true,
      data: {
        id: NEW_IMAGE,
        width: 800,
        height: 600,
        previewUrl: `https://res.cloudinary.com/demo/image/authenticated/s--sig12345--/${newPath}`,
      },
    });
    expect(mocks.cloudinary.downloadCloudinaryImage).toHaveBeenCalledWith(newPath);
    const ready = admin.queries.find((q) => q.op === "update")!;
    expect(ready.payload).toMatchObject({ status: "ready", width: 800, height: 600 });
    expect(ready.filters).toMatchObject({ id: NEW_IMAGE, status: "pending" });
    const attach = user.queries.find((q) => q.table === "products" && q.op === "update")!;
    expect(attach.payload).toEqual({ image_id: NEW_IMAGE });
    expect(deletes(user)).toEqual([]);
  });

  it("replaces: deletes the previous image row, then its Cloudinary asset", async () => {
    const { user } = setup({ previousImage: OLD_IMAGE });
    expect((await service.finalizeProductImageUpload(NEW_IMAGE)).ok).toBe(true);
    expect(deletes(user)).toEqual([OLD_IMAGE]);
    expect(mocks.cloudinary.deleteCloudinaryImage).toHaveBeenCalledWith(oldPath);
  });

  it("rejects bytes that don't match the declared type and discards the upload", async () => {
    const { user, admin } = setup({ bytes: jpeg(800, 600) });
    const result = await service.finalizeProductImageUpload(NEW_IMAGE);

    expect(result).toEqual({ ok: false, error: "The file's contents don't match its type." });
    expect(admin.queries).toHaveLength(0);
    expect(deletes(user)).toEqual([NEW_IMAGE]);
    expect(mocks.cloudinary.deleteCloudinaryImage).toHaveBeenCalledWith(newPath);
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

  it("cleans up when the upload never reached Cloudinary", async () => {
    const { user } = setup({ bytes: null });
    expect(await service.finalizeProductImageUpload(NEW_IMAGE)).toEqual({
      ok: false,
      error: "The upload didn't complete. Try again.",
    });
    expect(deletes(user)).toEqual([NEW_IMAGE]);
    expect(mocks.cloudinary.deleteCloudinaryImage).toHaveBeenCalledWith(newPath);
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

  it("reserves a row and returns signed Cloudinary upload fields", async () => {
    const user = setupReserve();
    const result = await service.createProductImageUpload(input);
    expect(result).toMatchObject({
      ok: true,
      data: {
        imageId: NEW_IMAGE,
        productId: PRODUCT,
        uploadUrl: "https://api.cloudinary.com/v1_1/demo/image/upload",
        fields: {
          public_id: `products/${PRODUCT}/${NEW_IMAGE}`,
          type: "authenticated",
          overwrite: "false",
        },
      },
    });
    expect(user.queries.find((q) => q.op === "insert")!.payload).toEqual({
      product_id: PRODUCT,
      mime_type: "image/png",
      rights_confirmed: true,
    });
  });

  it("fails early when Cloudinary is not configured", async () => {
    const user = setupReserve();
    mocks.cloudinary.isCloudinaryConfigured.mockReturnValue(false);
    const result = await service.createProductImageUpload(input);
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/Cloudinary/i) });
    expect(user.queries).toHaveLength(0);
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

  it("releases the reservation if the upload ticket can't be created", async () => {
    const user = setupReserve();
    mocks.cloudinary.createCloudinaryUploadTicket.mockReturnValueOnce(null);
    expect((await service.createProductImageUpload(input)).ok).toBe(false);
    expect(deletes(user)).toEqual([NEW_IMAGE]);
  });
});

describe("removeProductImage", () => {
  it("detaches first, then deletes the row and the Cloudinary asset", async () => {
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
    expect(mocks.cloudinary.deleteCloudinaryImage).toHaveBeenCalledWith(oldPath);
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

  it("serves a published image from Cloudinary with its type and a short public cache", async () => {
    (mocks.anon as FakeClient).rpc.mockResolvedValueOnce({ data: true as never, error: null });
    mocks.cloudinary.downloadCloudinaryImage.mockResolvedValueOnce({
      ok: true,
      bytes: png(10, 10),
      contentType: "image/png",
    });
    const response = await call(newPath);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("cache-control")).toMatch(/public, max-age=300/);
    expect((mocks.anon as FakeClient).rpc).toHaveBeenCalledWith("is_published_product_image", {
      p_name: newPath,
    });
    expect(mocks.cloudinary.downloadCloudinaryImage).toHaveBeenCalledWith(newPath);
  });

  it("falls back cleanly when is_published_product_image migration is not pushed yet", async () => {
    const anon = mocks.anon as FakeClient;
    anon.rpc
      .mockResolvedValueOnce({
        data: null as never,
        error: { code: "PGRST202", message: "Could not find the function is_published_product_image" } as never,
      })
      .mockResolvedValueOnce({
        data: [{ enabled: true, contact_email: null, clicks_enabled: false }] as never,
        error: null,
      });
    mocks.admin = createFakeClient((q) => {
      if (q.table === "product_images") {
        return { data: { id: NEW_IMAGE, product_id: PRODUCT, status: "ready" } };
      }
      if (q.table === "products") {
        return { data: { id: PRODUCT, image_id: NEW_IMAGE, is_public: true } };
      }
      return { data: null };
    });
    mocks.cloudinary.downloadCloudinaryImage.mockResolvedValueOnce({
      ok: true,
      bytes: png(10, 10),
      contentType: "image/png",
    });

    const response = await call(newPath);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(mocks.cloudinary.downloadCloudinaryImage).toHaveBeenCalledWith(newPath);
  });

  it("404s when the policy denies it (draft, replaced or pending image)", async () => {
    (mocks.anon as FakeClient).rpc.mockResolvedValueOnce({ data: false as never, error: null });
    expect((await call(newPath)).status).toBe(404);
    expect(mocks.cloudinary.downloadCloudinaryImage).not.toHaveBeenCalled();
  });

  it("404s on malformed paths without contacting DB or Cloudinary", async () => {
    expect((await call(`products/${PRODUCT}/../../secret.png`)).status).toBe(404);
    expect((mocks.anon as FakeClient).rpc).not.toHaveBeenCalled();
    expect(mocks.cloudinary.downloadCloudinaryImage).not.toHaveBeenCalled();
  });

  it("returns 503 (not cached) when Cloudinary is down", async () => {
    (mocks.anon as FakeClient).rpc.mockResolvedValueOnce({ data: true as never, error: null });
    mocks.cloudinary.downloadCloudinaryImage.mockResolvedValueOnce({ ok: false, status: 502 });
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

  it("deletes orphan rows, then their Cloudinary assets", async () => {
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
    expect(mocks.cloudinary.deleteCloudinaryImages).toHaveBeenCalledWith([
      newPath,
      `products/${PRODUCT}/stray.webp`,
    ]);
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
    expect(mocks.cloudinary.deleteCloudinaryImages).not.toHaveBeenCalled();
  });
});
