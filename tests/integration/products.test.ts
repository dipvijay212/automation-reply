import { beforeEach, describe, expect, it, vi } from "vitest";

import { toIstDate, todayIst } from "@/lib/products/price-verification";

import { createFakeClient, type Query } from "../support/fake-supabase-db";

const mocks = vi.hoisted(() => ({
  user: null as unknown,
  cloudinary: {
    createCloudinarySignedDeliveryUrl: vi.fn((path: string) => `https://signed.test/${path}`),
    deleteCloudinaryImages: vi.fn(async (paths: string[]) => ({
      deleted: paths.length,
      errors: [],
    })),
  },
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => mocks.user }));
vi.mock("@/lib/cloudinary/server", () => mocks.cloudinary);

const service = await import("@/services/products.service");
const { productListParamsSchema } = await import("@/lib/validations/products");

const ID = "6f1c1f0e-9a51-4f7b-8b3a-1e2d3c4b5a69";
type Fake = ReturnType<typeof createFakeClient>;

const validForm = {
  name: "Wireless Earbuds",
  slug: "wireless-earbuds",
  description: "",
  category: "  Home   Audio ",
  displayPrice: "1299",
  originalPrice: "2999",
  priceVerifiedOn: todayIst(),
  isActive: true,
  isPublished: true,
  isFeatured: false,
};

function use(resolve: (q: Query) => { data?: unknown; error?: unknown; count?: number }) {
  const client = createFakeClient(resolve);
  mocks.user = client;
  return client;
}

const writes = (client: Fake) => client.queries.filter((q) => q.op !== "select");

describe("createProduct", () => {
  it("inserts normalised values without a product code (the database assigns it)", async () => {
    const client = use((q) =>
      q.op === "insert" ? { data: { id: ID, product_code: "DK-0007" } } : {},
    );
    const result = await service.createProduct(validForm);

    expect(result).toEqual({
      ok: true,
      data: { id: ID, productCode: "DK-0007" },
      message: "Product DK-0007 created.",
    });
    const payload = writes(client)[0]!.payload as Record<string, unknown>;
    expect(payload).not.toHaveProperty("product_code");
    expect(payload).toMatchObject({
      category: "home audio",
      description: null,
      display_price: 1299,
      original_price: 2999,
      currency: "INR",
      is_published: true,
    });
    expect(toIstDate(payload.price_last_verified_at as string)).toBe(todayIst());
  });

  it("validates before touching the database", async () => {
    const client = use(() => ({}));
    const result = await service.createProduct({
      ...validForm,
      name: " ",
      originalPrice: "999",
      priceVerifiedOn: "",
    });
    expect(result.ok).toBe(false);
    expect(result.ok ? null : result.fieldErrors).toMatchObject({
      name: [expect.any(String)],
      originalPrice: [expect.stringMatching(/can't be lower/)],
      priceVerifiedOn: [expect.stringMatching(/date you checked/)],
    });
    expect(client.queries).toHaveLength(0);
  });

  it("reports a duplicate slug on the slug field", async () => {
    use(() => ({
      error: {
        code: "23505",
        message: 'duplicate key value violates unique constraint "products_slug_key"',
      },
    }));
    const result = await service.createProduct(validForm);
    expect(result).toMatchObject({
      ok: false,
      fieldErrors: { slug: ["Another product already uses this slug"] },
    });
  });
});

describe("updateProduct", () => {
  const stored = {
    display_price: 1299,
    original_price: 2999,
    price_last_verified_at: "2026-12-01T06:30:00.000Z",
    archived_at: null,
  };

  it("requires a new check date when the price changes", async () => {
    const client = use((q) => (q.op === "select" ? { data: stored } : {}));
    const result = await service.updateProduct(ID, {
      ...validForm,
      displayPrice: "999",
      priceVerifiedOn: "2026-12-01",
    });
    expect(result).toMatchObject({
      ok: false,
      fieldErrors: { priceVerifiedOn: [expect.stringMatching(/changed the price/)] },
    });
    expect(writes(client)).toHaveLength(0);
  });

  it("keeps the stored timestamp when neither price nor date changed", async () => {
    const client = use((q) => (q.op === "select" ? { data: stored } : {}));
    const result = await service.updateProduct(ID, {
      ...validForm,
      name: "Renamed",
      priceVerifiedOn: "2026-12-01",
    });
    expect(result.ok).toBe(true);
    expect(writes(client)[0]!.payload).toMatchObject({
      name: "Renamed",
      price_last_verified_at: stored.price_last_verified_at,
    });
  });

  it("refuses to publish an archived product", async () => {
    use((q) =>
      q.op === "select" ? { data: { ...stored, archived_at: "2026-12-10T00:00:00Z" } } : {},
    );
    const result = await service.updateProduct(ID, {
      ...validForm,
      priceVerifiedOn: "2026-12-01",
    });
    expect(result).toEqual({
      ok: false,
      error: "Archived products can't be published. Restore it first.",
      fieldErrors: undefined,
    });
  });

  it("says when the product no longer exists", async () => {
    use(() => ({ data: null }));
    expect(await service.updateProduct(ID, validForm)).toMatchObject({
      ok: false,
      error: "This product no longer exists.",
    });
  });
});

describe("searchProducts", () => {
  const row = (n: number, image: string | null) => ({
    id: `${ID.slice(0, -1)}${n}`,
    product_code: `DK-000${n}`,
    image_path: image,
    image_url: null,
    total_count: 30,
  });

  it("passes filters to search_products and signs image thumbnails", async () => {
    const client = use(() => ({}));
    client.rpc.mockResolvedValueOnce({
      data: [row(1, "products/a/b.webp"), row(2, null)],
      error: null,
    });
    const params = productListParamsSchema.parse({
      q: "buds",
      status: "public",
      retailer: "amazon",
      min: "100",
      sort: "price_asc",
      page: "2",
    });

    const list = await service.searchProducts(params);
    expect(client.rpc).toHaveBeenCalledWith("search_products", {
      p_query: "buds",
      p_category: undefined,
      p_status: "public",
      p_retailer: "amazon",
      p_min_price: 100,
      p_max_price: undefined,
      p_sort: "price_asc",
      p_limit: 24,
      p_offset: 24,
    });
    expect(list).toMatchObject({ total: 30, page: 2, pageCount: 2 });
    expect(list.rows.map((r) => r.thumbnailUrl)).toEqual([
      "https://signed.test/products/a/b.webp",
      null,
    ]);
    expect(list.rows[0]).not.toHaveProperty("total_count");
  });

  it("falls back to the first page when the requested page is past the end", async () => {
    const client = use(() => ({}));
    client.rpc
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({ data: [row(1, null)], error: null });
    const list = await service.searchProducts(productListParamsSchema.parse({ page: "9" }));
    expect(list.page).toBe(1);
    expect(client.rpc).toHaveBeenLastCalledWith(
      "search_products",
      expect.objectContaining({ p_offset: 0 }),
    );
  });

  it("throws on database errors (the error boundary shows a retry)", async () => {
    const client = use(() => ({}));
    client.rpc.mockResolvedValueOnce({ data: null as never, error: { message: "boom" } as never });
    await expect(service.searchProducts(productListParamsSchema.parse({}))).rejects.toThrow(
      "Could not load products.",
    );
  });
});

describe("archive, duplicate and delete", () => {
  let client: Fake;
  beforeEach(() => {
    client = use(() => ({}));
  });

  it("archives and reports paused automations", async () => {
    client.rpc.mockResolvedValueOnce({ data: 2 as never, error: null });
    const result = await service.archiveProduct(ID, true);
    expect(client.rpc).toHaveBeenCalledWith("archive_product", {
      p_id: ID,
      p_pause_automations: true,
    });
    expect(result).toMatchObject({
      ok: true,
      message: "Product archived and 2 automations paused.",
    });
  });

  it("duplicates and returns the copy's id", async () => {
    client.rpc.mockResolvedValueOnce({ data: "copy-id" as never, error: null });
    expect(await service.duplicateProduct(ID)).toMatchObject({ ok: true, data: { id: "copy-id" } });
  });

  it.each([
    ["DK001", /Archive the product before deleting/],
    ["DK002", /Automations use this product/],
    ["DK003", /click history/],
  ])("explains a refused delete (%s)", async (code, message) => {
    client.rpc.mockResolvedValueOnce({
      data: null as never,
      error: { code, message: "x" } as never,
    });
    const result = await service.deleteProduct(ID);
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(message) });
    expect(mocks.cloudinary.deleteCloudinaryImages).not.toHaveBeenCalled();
  });

  it("deletes the image files after the product", async () => {
    mocks.cloudinary.deleteCloudinaryImages.mockClear();
    client.rpc.mockResolvedValueOnce({ data: ["products/x/y.webp"] as never, error: null });
    expect(await service.deleteProduct(ID)).toMatchObject({ ok: true });
    expect(mocks.cloudinary.deleteCloudinaryImages).toHaveBeenCalledWith(["products/x/y.webp"]);
  });

  it("lists active automations before archiving", async () => {
    use((q) => (q.table === "automations" ? { data: [{ id: "a1", name: "Earbuds reply" }] } : {}));
    expect(await service.getArchiveImpact(ID)).toEqual({
      ok: true,
      data: { activeAutomations: [{ id: "a1", name: "Earbuds reply" }] },
    });
  });
});
