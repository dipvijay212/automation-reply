import { beforeEach, expect, it, vi } from "vitest";

import { createFakeClient } from "../support/fake-supabase-db";

const mocks = vi.hoisted(() => ({ user: null as unknown, requireAdmin: vi.fn(), tag: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => mocks.user }));
vi.mock("@/lib/auth/dal", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("next/cache", () => ({ updateTag: mocks.tag, cacheTag: vi.fn(), cacheLife: vi.fn() }));

const { setPublicPageEnabledAction, savePublicPageContactAction } =
  await import("@/lib/public-page/actions");

const PROGRAMS = [
  { network: "earnkaro", retailer: "flipkart", links: 2 },
  { network: "amazon_associates", retailer: "amazon", links: 1 },
];

function use(updateError?: { code: string }) {
  const client = createFakeClient((q) =>
    q.op === "update" ? { data: [{ key: "k" }], error: updateError } : { data: [] },
  );
  client.rpc.mockResolvedValue({
    data: [{ published_products: 3, products_without_link: 0, programs: PROGRAMS }],
    error: null,
  });
  mocks.user = client;
  return () => client.queries.filter((q) => q.op === "update").map((q) => q.payload);
}

beforeEach(() => {
  mocks.tag.mockClear();
  mocks.requireAdmin.mockReset();
});

it("needs every program confirmed before switching on", async () => {
  const updates = use();
  expect(await setPublicPageEnabledAction(true, ["earnkaro:flipkart"])).toMatchObject({
    ok: false,
  });
  expect(updates()).toEqual([]);
  expect(mocks.tag).not.toHaveBeenCalled();
});

it("switches on and refreshes the cache", async () => {
  const updates = use();
  const all = ["earnkaro:flipkart", "amazon_associates:amazon"];
  expect(await setPublicPageEnabledAction(true, all)).toMatchObject({ ok: true });
  expect(updates()).toEqual([{ value: true }]);
  expect(mocks.tag).toHaveBeenCalledWith("catalog");
});

it("switches off without any confirmation", async () => {
  const updates = use();
  expect(await setPublicPageEnabledAction(false, [])).toMatchObject({ ok: true });
  expect(updates()).toEqual([{ value: false }]);
});

it("explains a refusal by the database", async () => {
  use({ code: "DK041" });
  const all = PROGRAMS.map((p) => `${p.network}:${p.retailer}`);
  expect(await setPublicPageEnabledAction(true, all)).toMatchObject({
    ok: false,
    error: "Add a contact email first.",
  });
});

it("rejects an invalid contact address", async () => {
  const updates = use();
  expect(await savePublicPageContactAction("nope")).toMatchObject({ ok: false });
  expect(updates()).toEqual([]);
});

it("does nothing for anyone but the admin", async () => {
  const updates = use();
  mocks.requireAdmin.mockRejectedValue(new Error("redirect"));
  await expect(setPublicPageEnabledAction(false, [])).rejects.toThrow("redirect");
  await expect(savePublicPageContactAction("a@b.co")).rejects.toThrow("redirect");
  expect(updates()).toEqual([]);
});
