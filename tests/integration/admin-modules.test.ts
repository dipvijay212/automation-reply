import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeClient } from "../support/fake-supabase-db";

const mocks = vi.hoisted(() => ({
  authStatus: { kind: "admin", session: { userId: "admin-1", email: "admin@dealkhoj.test" } } as
    | { kind: "anonymous" }
    | { kind: "forbidden" }
    | { kind: "admin"; session: { userId: string; email: string } },
  user: null as unknown,
  requireAdmin: vi.fn(),
  tag: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => mocks.user }));
vi.mock("@/lib/auth/dal", () => ({
  requireAdmin: mocks.requireAdmin,
  getAuthStatus: async () => mocks.authStatus,
}));
vi.mock("next/cache", () => ({ updateTag: mocks.tag }));
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, connection: vi.fn() };
});

const exportProducts = await import("@/app/api/admin/export/products/route");
const exportAnalytics = await import("@/app/api/admin/export/analytics/route");
const messageActions = await import("@/lib/messages/actions");
const settingsActions = await import("@/lib/settings/actions");

beforeEach(() => {
  mocks.authStatus = { kind: "admin", session: { userId: "admin-1", email: "admin@dealkhoj.test" } };
  mocks.requireAdmin.mockReset();
  mocks.tag.mockClear();
});

describe("CSV export route authorization and formula safety", () => {
  it("blocks anonymous and non-admin requests", async () => {
    mocks.authStatus = { kind: "anonymous" };
    expect((await exportProducts.GET()).status).toBe(401);

    mocks.authStatus = { kind: "forbidden" };
    expect((await exportProducts.GET()).status).toBe(403);
  });

  it("exports sanitized product CSV and records an audit entry", async () => {
    const client = createFakeClient(() => ({ data: [] }));
    client.rpc.mockImplementation(async (fn: string) => {
      if (fn === "search_products") {
        return {
          data: [
            {
              product_code: "DK-0001",
              name: "=SUM(1,2)",
              slug: "sum",
              category: "tech",
              display_price: 999,
              original_price: 1999,
              currency: "INR",
              price_last_verified_at: "2026-12-17T00:00:00Z",
              is_active: true,
              is_published: true,
              is_featured: false,
              is_public: true,
              archived_at: null,
              retailers: ["amazon"],
              active_automations: 1,
              created_at: "2026-12-17T00:00:00Z",
              updated_at: "2026-12-17T00:00:00Z",
              total_count: 1,
            },
          ],
          error: null,
        };
      }
      return { data: [], error: null };
    });
    mocks.user = client;

    const response = await exportProducts.GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/csv");
    const body = await response.text();
    expect(body).toContain("'=SUM(1,2)");
    expect(client.rpc).toHaveBeenCalledWith(
      "record_admin_audit",
      expect.objectContaining({ p_action: "export_csv", p_table_name: "products" }),
    );
  });

  it("exports analytics CSV without customer identifiers", async () => {
    const client = createFakeClient(() => ({ data: [] }));
    client.rpc.mockImplementation(async (fn: string) => {
      if (fn === "analytics_series") {
        return {
          data: [
            {
              bucket: "2026-12-17T00:00:00+05:30",
              comments_received: 5,
              comments_matched: 3,
              replies_accepted: 2,
              replies_failed: 1,
              replies_uncertain: 0,
              product_views: 10,
              product_page_clicks: 4,
              clicks: 6,
            },
          ],
          error: null,
        };
      }
      if (fn === "analytics_top_products") {
        return {
          data: [
            {
              product_code: "DK-0001",
              name: "Earbuds",
              replies_accepted: 2,
              replies_failed: 1,
              product_views: 10,
              product_page_clicks: 4,
              clicks: 6,
              total_count: 1,
            },
          ],
          error: null,
        };
      }
      return { data: [], error: null };
    });
    mocks.user = client;

    const req = new NextRequest("https://dealkhoj.test/api/admin/export/analytics?range=7d");
    const response = await exportAnalytics.GET(req);
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain("time_series");
    expect(body).toContain("product_summary,DK-0001,Earbuds");
  });
});

describe("retryFailedMessageAction and settings actions", () => {
  it("translates database retry codes cleanly", async () => {
    const client = createFakeClient(() => ({ data: [] }));
    client.rpc.mockResolvedValue({ data: [], error: { code: "DK032", message: "ineligible" } as never });
    mocks.user = client;

    const res = await messageActions.retryFailedMessageAction("11111111-1111-4111-8111-111111111111");
    expect(res).toEqual({
      ok: false,
      error: "This failure is permanent and cannot be retried safely.",
    });
  });

  it("refreshes catalog cache tag when saving brand settings", async () => {
    const client = createFakeClient(() => ({ data: [], error: null }));
    mocks.user = client;

    const res = await settingsActions.saveBrandSettingsAction({
      brandName: "DealKhoj Pro",
      brandLogoUrl: "https://example.com/logo.png",
      tagline: "Best deals",
    });
    expect(res).toMatchObject({ ok: true });
    expect(mocks.tag).toHaveBeenCalledWith("catalog");
  });
});
