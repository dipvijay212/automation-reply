import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeClient, type Query, type Result } from "../support/fake-supabase-db";

const mocks = vi.hoisted(() => ({
  user: null as unknown,
  admin: { rpc: vi.fn() },
  requireAdmin: vi.fn(),
  tag: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => mocks.user }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => mocks.admin }));
vi.mock("@/lib/auth/dal", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("next/cache", () => ({ updateTag: mocks.tag, cacheTag: vi.fn(), cacheLife: vi.fn() }));

const { POST } = await import("@/app/api/shop-events/route");
const { getAnalyticsReport } = await import("@/services/analytics.service");
const { saveEarningAction, deleteEarningAction, importEarningsAction } =
  await import("@/lib/earnings/actions");
const { setClicksEnabledAction } = await import("@/lib/public-page/actions");

function signIn(resolve: (q: Query) => Result = () => ({ data: [{ id: "x" }] })) {
  const client = createFakeClient(resolve);
  mocks.user = client;
  return client;
}

beforeEach(() => {
  mocks.requireAdmin.mockReset();
  mocks.tag.mockClear();
  mocks.admin.rpc.mockReset().mockResolvedValue({ data: true, error: null });
});

describe("POST /api/shop-events", () => {
  const BROWSER = {
    "sec-fetch-site": "same-origin",
    "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1",
  };
  const post = async (body: unknown, headers: Record<string, string> = BROWSER) => {
    const response = await POST(
      new NextRequest("https://dealkhoj.test/api/shop-events", {
        method: "POST",
        headers: { host: "dealkhoj.test", ...headers },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
    );
    expect(response.status).toBe(204);
    expect(response.headers.get("set-cookie")).toBeNull();
    return mocks.admin.rpc.mock.calls;
  };
  const CLICK = { event: "product_click", code: "DK-0001" };

  it("passes on the product and the event, nothing about the visitor", async () => {
    const calls = await post(CLICK, {
      ...BROWSER,
      cookie: "a=b",
      referer: "https://dealkhoj.test/shop?q=secret",
      "x-forwarded-for": "203.0.113.7",
    });
    expect(calls).toEqual([["record_shop_event", { p_code: "DK-0001", p_event: "product_click" }]]);
  });

  it("ignores other websites, bots and malformed events", async () => {
    await post(CLICK, { ...BROWSER, "sec-fetch-site": "cross-site" });
    await post(CLICK, { "user-agent": BROWSER["user-agent"] });
    await post(CLICK, { "user-agent": BROWSER["user-agent"], origin: "https://evil.test" });
    await post(CLICK, { ...BROWSER, "user-agent": "Googlebot/2.1" });
    await post("not json");
    await post("null");
    await post({ ...CLICK, event: "purchase" });
    await post({ ...CLICK, code: "../x" });
    await post({ ...CLICK, email: "a@b.test" });
    await post({ ...CLICK, code: "A".repeat(300) });
    expect(mocks.admin.rpc).not.toHaveBeenCalled();
  });

  it("works in browsers that send only Origin, and when counting fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.admin.rpc.mockResolvedValue({ data: null, error: { message: "down" } });
    const calls = await post(CLICK, {
      "user-agent": BROWSER["user-agent"],
      origin: "https://dealkhoj.test",
    });
    expect(calls).toHaveLength(1);
  });
});

describe("report", () => {
  it("leaves hours still to come empty instead of 0", async () => {
    const row = (bucket: string, n: number) => ({
      bucket,
      comments_received: n,
      comments_matched: n,
      replies_accepted: n,
      replies_failed: 0,
      replies_uncertain: 0,
      product_views: 0,
      product_page_clicks: 0,
      clicks: 0,
    });
    signIn().rpc.mockResolvedValue({
      data: [
        row("2026-12-17T05:30:00Z", 2),
        row("2026-12-17T06:30:00Z", 1),
        row("2026-12-17T07:30:00Z", 0),
      ],
      error: null,
    });
    const { points, totals, rates } = await getAnalyticsReport(
      { range: "today", from: "2026-12-17", to: "2026-12-17" },
      new Date("2026-12-17T07:00:00Z"),
    );
    expect(points.map((p) => [p.label, p.commentsReceived])).toEqual([
      [expect.stringMatching(/^11\sam$/i), 2],
      [expect.stringMatching(/^12\spm$/i), 1],
      [expect.stringMatching(/^1\spm$/i), null],
    ]);
    expect(totals).toMatchObject({ commentsReceived: 3, repliesAccepted: 3 });
    expect(rates).toMatchObject({ match: 1, acceptance: 1, failure: 0, clickThrough: null });
  });
});

describe("click counting switch", () => {
  const PROGRAM = { network: "amazon_associates", retailer: "amazon", links: 1 };
  const prepare = () => {
    const client = signIn(() => ({ data: [{ key: "k" }] }));
    client.rpc.mockResolvedValue({
      data: [{ published_products: 1, products_without_link: 0, programs: [PROGRAM] }],
      error: null,
    });
    return () => client.queries.filter((q) => q.op === "update");
  };

  it("needs every program confirmed, and refreshes the public pages", async () => {
    const updates = prepare();
    expect(await setClicksEnabledAction(true, [])).toMatchObject({ ok: false });
    expect(updates()).toEqual([]);
    expect(await setClicksEnabledAction(true, ["amazon_associates:amazon"])).toMatchObject({
      ok: true,
    });
    expect(updates()).toMatchObject([
      { payload: { value: true }, filters: { key: "analytics.clicks_enabled" } },
    ]);
    expect(mocks.tag).toHaveBeenCalledWith("catalog");
  });
});

describe("commissions", () => {
  const ID = "33333333-3333-4333-8333-333333333333";
  const INPUT = {
    earned_on: "2026-12-10",
    affiliate_network: "earnkaro" as const,
    status: "pending" as const,
    amount: "125.50",
    reference: "",
    note: "",
  };

  it("are saved for admins only", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("no"));
    const client = signIn();
    await expect(saveEarningAction(INPUT)).rejects.toThrow("no");
    await expect(deleteEarningAction(ID)).rejects.toThrow("no");
    await expect(importEarningsAction("")).rejects.toThrow("no");
    expect(client.queries).toEqual([]);
  });

  it("are added and changed", async () => {
    const client = signIn();
    expect(await saveEarningAction(INPUT)).toMatchObject({ ok: true });
    expect(await saveEarningAction(INPUT, ID)).toMatchObject({ ok: true });
    expect(client.queries).toMatchObject([
      { op: "insert", payload: { amount: 125.5, reference: null } },
      { op: "update", filters: { id: ID } },
    ]);
  });

  it("explain what is wrong", async () => {
    const client = signIn(() => ({ error: { code: "23505" } }));
    expect(await saveEarningAction({ ...INPUT, amount: "abc" })).toMatchObject({
      ok: false,
      fieldErrors: { amount: [expect.stringContaining("rupees")] },
    });
    expect(client.queries).toEqual([]);
    expect(await saveEarningAction({ ...INPUT, reference: "A" })).toMatchObject({
      ok: false,
      fieldErrors: { reference: [expect.stringContaining("already")] },
    });
    signIn(() => ({ data: [] }));
    expect(await saveEarningAction(INPUT, ID)).toMatchObject({ ok: false });
  });

  it("are checked again on import", async () => {
    const { rpc } = signIn();
    rpc.mockResolvedValue({ data: [{ added: 1, updated: 0 }], error: null });
    const header = "date,program,status,amount,reference\n";
    expect(await importEarningsAction(`${header}2026-12-01,earnkaro,paid,x,A`)).toMatchObject({
      ok: false,
      error: expect.stringContaining("Row 1"),
    });
    expect(rpc).not.toHaveBeenCalled();
    expect(await importEarningsAction(`${header}2026-12-01,earnkaro,paid,5,A`)).toEqual({
      ok: true,
      data: undefined,
      message: "Added 1, updated 0.",
    });
  });
});
