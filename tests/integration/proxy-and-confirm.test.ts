import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RECOVERY_COOKIE, verifyRecoveryToken } from "@/lib/auth/recovery-token";

import { createFakeSupabase, type FakeSupabase } from "../support/fake-supabase";
import { createCookieJar } from "../support/next-mocks";

const mocks = vi.hoisted(() => ({ supabase: null as unknown, jar: null as unknown }));

vi.mock("@supabase/ssr", () => ({ createServerClient: () => mocks.supabase }));
vi.mock("next/headers", () => ({ cookies: async () => (mocks.jar as { api: unknown }).api }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => mocks.supabase }));

const { proxy } = await import("@/proxy");
const { GET: confirm } = await import("@/app/auth/confirm/route");

const ADMIN = { id: "11111111-1111-4111-8111-111111111111", email: "admin@dealkhoj.test" };
const BASE = "https://dealkhoj.test";

function use(supabase: FakeSupabase) {
  mocks.supabase = supabase;
  return supabase;
}
function request(path: string, cookie?: string) {
  return new NextRequest(`${BASE}${path}`, cookie ? { headers: { cookie } } : undefined);
}
function location(response: Response) {
  const value = response.headers.get("location");
  return value ? value.replace(BASE, "") : null;
}

describe("proxy.ts (optimistic route protection)", () => {
  it("redirects anonymous visitors from admin routes to login, keeping the destination", async () => {
    use(createFakeSupabase({ user: null }));
    const response = await proxy(request("/admin/products?page=2"));
    expect(response.status).toBe(307);
    expect(location(response)).toBe("/login?next=%2Fadmin%2Fproducts%3Fpage%3D2");
  });

  it("flags an expired session when a stale auth cookie is present", async () => {
    use(createFakeSupabase({ user: null }));
    const response = await proxy(request("/admin/dashboard", "sb-projectref-auth-token=stale"));
    expect(location(response)).toBe("/login?next=%2Fadmin%2Fdashboard&reason=session_expired");
  });

  it("lets signed-in users through to admin routes (the DAL then checks the role)", async () => {
    use(createFakeSupabase({ user: ADMIN }));
    const response = await proxy(request("/admin/dashboard"));
    expect(location(response)).toBeNull();
  });

  it("sends signed-in users away from the login page", async () => {
    use(createFakeSupabase({ user: ADMIN }));
    expect(location(await proxy(request("/login")))).toBe("/admin/dashboard");
  });

  it("does not redirect the reset page (it needs the recovery session)", async () => {
    use(createFakeSupabase({ user: ADMIN }));
    expect(location(await proxy(request("/reset-password")))).toBeNull();
  });
});

describe("/auth/confirm (password recovery links)", () => {
  let jar: ReturnType<typeof createCookieJar>;
  beforeEach(() => {
    jar = createCookieJar();
    mocks.jar = jar;
  });

  it("verifies a token_hash link, issues the recovery cookie and opens the reset page", async () => {
    const supabase = use(createFakeSupabase({ user: ADMIN }));
    const response = await confirm(
      request("/auth/confirm?token_hash=abc&type=recovery&next=/reset-password"),
    );
    expect(location(response)).toBe("/reset-password");
    expect(supabase.auth.verifyOtp).toHaveBeenCalledWith({ type: "recovery", token_hash: "abc" });
    expect(
      verifyRecoveryToken(
        jar.store.get(RECOVERY_COOKIE),
        ADMIN.id,
        process.env.SUPABASE_SECRET_KEY!,
      ),
    ).toBe(true);
  });

  it("supports the PKCE ?code= link", async () => {
    const supabase = use(createFakeSupabase({ user: ADMIN }));
    const response = await confirm(request("/auth/confirm?code=xyz&next=%2Freset-password"));
    expect(location(response)).toBe("/reset-password");
    expect(supabase.auth.exchangeCodeForSession).toHaveBeenCalledWith("xyz");
  });

  it("reports expired links", async () => {
    const supabase = use(createFakeSupabase({ user: ADMIN }));
    supabase.auth.verifyOtp.mockResolvedValueOnce({
      data: { user: null },
      error: Object.assign(new Error("expired"), { code: "otp_expired" }),
    });
    const response = await confirm(request("/auth/confirm?token_hash=old&type=recovery"));
    expect(location(response)).toBe("/forgot-password?error=link_expired");
    expect(jar.store.has(RECOVERY_COOKIE)).toBe(false);
  });

  it("rejects links without a token and non-recovery types", async () => {
    use(createFakeSupabase({ user: ADMIN }));
    expect(location(await confirm(request("/auth/confirm")))).toBe(
      "/forgot-password?error=link_invalid",
    );
    expect(location(await confirm(request("/auth/confirm?token_hash=abc&type=signup")))).toBe(
      "/forgot-password?error=link_invalid",
    );
    expect(jar.store.has(RECOVERY_COOKIE)).toBe(false);
  });

  it("never forwards elsewhere (no open redirect, no cookie for other targets)", async () => {
    use(createFakeSupabase({ user: ADMIN }));
    const external = await confirm(
      request("/auth/confirm?token_hash=abc&type=recovery&next=https://evil.example"),
    );
    expect(location(external)).toBe("/reset-password");
    const other = await confirm(
      request("/auth/confirm?token_hash=abc&type=recovery&next=/admin/settings"),
    );
    expect(location(other)).toBe("/forgot-password?error=link_invalid");
  });

  it("handles Supabase's own error redirect", async () => {
    use(createFakeSupabase({ user: ADMIN }));
    const response = await confirm(
      request("/auth/confirm?error=access_denied&error_code=otp_expired"),
    );
    expect(location(response)).toBe("/forgot-password?error=link_expired");
  });
});
