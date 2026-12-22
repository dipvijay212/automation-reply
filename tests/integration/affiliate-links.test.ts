import { describe, expect, it, vi } from "vitest";

import { todayIst } from "@/lib/products/price-verification";

import { createFakeClient, type Query } from "../support/fake-supabase-db";

const mocks = vi.hoisted(() => ({ user: null as unknown, requireAdmin: vi.fn(), tag: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => mocks.user }));
vi.mock("@/lib/auth/dal", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("next/cache", () => ({
  updateTag: mocks.tag,
  cacheTag: vi.fn(),
  cacheLife: vi.fn(),
}));

const service = await import("@/services/affiliate-links.service");
const actions = await import("@/lib/affiliate-links/actions");
const { linkListParamsSchema } = await import("@/lib/validations/affiliate-links");

const PRODUCT = "6f1c1f0e-9a51-4f7b-8b3a-1e2d3c4b5a69";
const LINK = "7f1c1f0e-9a51-4f7b-8b3a-1e2d3c4b5a69";

const form = {
  productId: PRODUCT,
  retailer: "amazon",
  affiliateNetwork: "earnkaro",
  originalUrl: "https://www.amazon.in/dp/X",
  affiliateUrl: "https://ekaro.in/abc?b=2&a=1",
  commissionRate: undefined,
  channels: [] as ("instagram_dm" | "public_page" | "telegram")[],
  confirmedChannels: [] as ("instagram_dm" | "public_page" | "telegram")[],
  isActive: true,
  verificationStatus: "unverified" as const,
  lastVerifiedOn: undefined,
  notes: undefined,
};
const approval = { confirmed_at: "2026-12-01T00:00:00Z", confirmed_by: "admin" };
const stored = {
  id: LINK,
  product_id: PRODUCT,
  retailer: "amazon",
  affiliate_network: "earnkaro",
  original_url: form.originalUrl,
  affiliate_url: form.affiliateUrl,
  channel_approvals: { instagram_dm: approval },
  allowed_channels: ["instagram_dm"],
  last_verified_at: "2026-12-01T06:30:00Z",
};

function use(resolve: (q: Query) => { data?: unknown; error?: unknown; count?: number }) {
  const client = createFakeClient(resolve);
  mocks.user = client;
  return client;
}
const useStored = () =>
  use((q) => (q.op === "select" ? { data: stored } : { data: [{ id: LINK }] }));
const written = (client: ReturnType<typeof use>) =>
  client.queries.find((q) => q.op !== "select")?.payload as Record<string, unknown> | undefined;

describe("createAffiliateLink", () => {
  it("saves URLs verbatim with every channel off and an unknown commission", async () => {
    const client = use(() => ({}));
    expect(await service.createAffiliateLink(form)).toMatchObject({
      ok: true,
      data: { productId: PRODUCT },
    });
    expect(written(client)).toMatchObject({
      product_id: PRODUCT,
      affiliate_url: form.affiliateUrl,
      commission_rate: null,
      allowed_channels: [],
      channel_approvals: {},
      verification_status: "unverified",
      last_verified_at: null,
    });
  });

  it("needs only the link people get, which then also stands for the product page", async () => {
    const client = use(() => ({}));
    const short = { ...form, originalUrl: "", affiliateUrl: "https://fktr.in/eeEwhb2" };
    expect(await service.createAffiliateLink(short)).toMatchObject({ ok: true });
    expect(written(client)).toMatchObject({
      original_url: "https://fktr.in/eeEwhb2",
      affiliate_url: "https://fktr.in/eeEwhb2",
    });
  });

  it("refuses a channel the admin didn't confirm", async () => {
    const client = use(() => ({}));
    const result = await service.createAffiliateLink({ ...form, channels: ["telegram"] });
    expect(result).toMatchObject({ ok: false, fieldErrors: { channels: [expect.any(String)] } });
    expect(client.queries).toHaveLength(0);
  });

  it("asks the database to stamp a confirmed channel", async () => {
    const client = use(() => ({}));
    await service.createAffiliateLink({
      ...form,
      channels: ["telegram"],
      confirmedChannels: ["telegram", "public_page"],
    });
    expect(written(client)).toMatchObject({
      allowed_channels: ["telegram"],
      channel_approvals: { telegram: { confirmed: true } },
    });
  });

  it("refuses unsupported retailers and networks", async () => {
    const client = use(() => ({}));
    expect(await service.createAffiliateLink({ ...form, retailer: "myntra" })).toMatchObject({
      fieldErrors: { retailer: [expect.any(String)] },
    });
    expect(
      await service.createAffiliateLink({ ...form, affiliateNetwork: "direct" }),
    ).toMatchObject({ fieldErrors: { affiliateNetwork: [expect.any(String)] } });
    expect(client.queries).toHaveLength(0);
  });

  it("reports a duplicate link on its field", async () => {
    use(() => ({
      error: {
        code: "23505",
        message: 'violates unique constraint "affiliate_links_product_affiliate_url_key"',
      },
    }));
    expect(await service.createAffiliateLink(form)).toMatchObject({
      ok: false,
      fieldErrors: { affiliateUrl: ["This product already has this affiliate link"] },
    });
  });
});

describe("updateAffiliateLink", () => {
  it("keeps earlier confirmations and never moves the link to another product", async () => {
    const client = useStored();
    const result = await service.updateAffiliateLink(LINK, {
      ...form,
      productId: LINK,
      channels: ["instagram_dm"],
    });
    expect(result).toMatchObject({ ok: true, data: { productId: PRODUCT } });
    expect(written(client)).toMatchObject({ channel_approvals: { instagram_dm: approval } });
    expect(written(client)).not.toHaveProperty("product_id");
  });

  it("needs new confirmations when the program changes", async () => {
    const client = useStored();
    const changed = {
      ...form,
      affiliateNetwork: "amazon_associates",
      channels: ["instagram_dm"],
    };
    expect(await service.updateAffiliateLink(LINK, changed)).toMatchObject({
      ok: false,
      fieldErrors: { channels: [expect.any(String)] },
    });
    expect(written(client)).toBeUndefined();
  });

  it("doesn't carry an old check over to a changed link", async () => {
    const client = useStored();
    const changed = {
      ...form,
      affiliateUrl: "https://ekaro.in/new",
      verificationStatus: "verified",
      lastVerifiedOn: "2026-12-01",
    };
    expect(await service.updateAffiliateLink(LINK, changed)).toMatchObject({
      ok: false,
      fieldErrors: { lastVerifiedOn: [expect.any(String)] },
    });
    expect(written(client)).toBeUndefined();

    const rechecked = { ...changed, lastVerifiedOn: todayIst() };
    expect((await service.updateAffiliateLink(LINK, rechecked)).ok).toBe(true);
  });

  it("allows an older retailer and network only while unchanged", async () => {
    const legacy = { ...stored, retailer: "myntra", affiliate_network: "direct" };
    use((q) => (q.op === "select" ? { data: legacy } : { data: [{ id: LINK }] }));
    const same = {
      ...form,
      retailer: "myntra",
      affiliateNetwork: "direct",
      originalUrl: "https://www.myntra.com/x",
    };
    expect((await service.updateAffiliateLink(LINK, same)).ok).toBe(true);
    expect((await service.updateAffiliateLink(LINK, { ...same, retailer: "ajio" })).ok).toBe(false);
  });

  it("reports a link that no longer exists", async () => {
    use(() => ({ data: null }));
    expect(await service.updateAffiliateLink(LINK, form)).toMatchObject({ ok: false });
    use(() => ({ data: [] }));
    expect(await service.setAffiliateLinkActive(LINK, true)).toMatchObject({ ok: false });
  });
});

describe("searchAffiliateLinks", () => {
  it("passes filters to the database and falls back to the first page", async () => {
    const client = use(() => ({}));
    const params = linkListParamsSchema.parse({ q: "buds", status: "inactive", page: "3" });
    const list = await service.searchAffiliateLinks(params);
    expect(client.rpc).toHaveBeenNthCalledWith(
      1,
      "search_affiliate_links",
      expect.objectContaining({ p_query: "buds", p_is_active: false, p_offset: 50 }),
    );
    expect(list).toEqual({ rows: [], total: 0, page: 1, pageCount: 1 });
  });
});

describe("actions", () => {
  it("refuse anyone who isn't the admin before touching the database", async () => {
    const client = useStored();
    mocks.requireAdmin.mockRejectedValue(new Error("not admin"));
    await expect(actions.createAffiliateLinkAction(form)).rejects.toThrow();
    await expect(actions.updateAffiliateLinkAction(LINK, form)).rejects.toThrow();
    await expect(actions.setAffiliateLinkActiveAction(LINK, true)).rejects.toThrow();
    expect(client.queries).toHaveLength(0);
    mocks.requireAdmin.mockReset();
  });

  it("refresh the public catalogue only after a successful change", async () => {
    const client = useStored();
    mocks.tag.mockClear();
    expect((await actions.setAffiliateLinkActiveAction("nope", true)).ok).toBe(false);
    expect(mocks.tag).not.toHaveBeenCalled();
    expect((await actions.setAffiliateLinkActiveAction(LINK, false)).ok).toBe(true);
    expect(written(client)).toEqual({ is_active: false });
    expect(mocks.tag).toHaveBeenCalledOnce();
  });
});
