import { AuthRetryableFetchError } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeSupabase } from "../support/fake-supabase";
import { captureRedirect, redirectMock } from "../support/next-mocks";

const mocks = vi.hoisted(() => ({ supabase: null as unknown }));

vi.mock("next/cache", () => ({ io: async () => undefined }));
vi.mock("next/navigation", () => ({ redirect: redirectMock }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => mocks.supabase }));

const { getAdminSession, getAuthStatus, requireAdmin } = await import("@/lib/auth/dal");

const ADMIN = { id: "11111111-1111-4111-8111-111111111111", email: "admin@dealkhoj.test" };
const OTHER = { id: "22222222-2222-4222-8222-222222222222", email: "someone@example.com" };

function use(supabase: FakeSupabase) {
  mocks.supabase = supabase;
  return supabase;
}

describe("requireAdmin (server-side route protection)", () => {
  beforeEach(() => {
    redirectMock.mockClear();
  });

  it("allows the provisioned admin", async () => {
    use(createFakeSupabase({ user: ADMIN, role: "admin" }));
    await expect(requireAdmin()).resolves.toEqual({ userId: ADMIN.id, email: ADMIN.email });
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("sends anonymous visitors to the login page", async () => {
    use(createFakeSupabase({ user: null }));
    expect(await captureRedirect(requireAdmin)).toBe("/login?reason=session_expired");
  });

  it("sends a signed-in non-admin (viewer role) to /unauthorized", async () => {
    use(createFakeSupabase({ user: ADMIN, role: "viewer" }));
    expect(await captureRedirect(requireAdmin)).toBe("/unauthorized");
  });

  it("sends an admin-role user with a non-allowlisted email to /unauthorized", async () => {
    use(createFakeSupabase({ user: OTHER, role: "admin" }));
    expect(await captureRedirect(requireAdmin)).toBe("/unauthorized");
  });

  it("treats a user without a profile row as unauthorized", async () => {
    use(createFakeSupabase({ user: ADMIN, role: null }));
    expect(await captureRedirect(requireAdmin)).toBe("/unauthorized");
  });

  it("reads the role from the database, never from JWT claims", async () => {
    const supabase = use(createFakeSupabase({ user: ADMIN, role: "viewer" }));
    // Even if a forged/edited claim said admin, the DAL ignores it.
    supabase.auth.getClaims.mockResolvedValueOnce({
      data: {
        claims: {
          sub: ADMIN.id,
          email: ADMIN.email,
          role: "admin",
          user_metadata: { role: "admin" },
        },
      },
      error: null,
    } as never);
    expect(await captureRedirect(requireAdmin)).toBe("/unauthorized");
    expect(supabase.from).toHaveBeenCalledWith("profiles");
  });

  it("throws (error page) instead of signing out when Supabase is unreachable", async () => {
    use(createFakeSupabase({ claimsError: new AuthRetryableFetchError("fetch failed", 0) }));
    await expect(getAuthStatus()).rejects.toThrow(/unreachable/);
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("throws when the profile cannot be loaded (e.g. migrations missing)", async () => {
    use(createFakeSupabase({ user: ADMIN, profileError: { message: "relation does not exist" } }));
    await expect(getAuthStatus()).rejects.toThrow(/profile/);
  });

  it("getAdminSession returns null for non-admins", async () => {
    use(createFakeSupabase({ user: OTHER, role: "viewer" }));
    await expect(getAdminSession()).resolves.toBeNull();
  });
});
