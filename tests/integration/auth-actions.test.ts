import { AuthApiError, AuthRetryableFetchError } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createRecoveryToken, RECOVERY_COOKIE } from "@/lib/auth/recovery-token";

import { createFakeSupabase, type FakeSupabase } from "../support/fake-supabase";
import { captureRedirect, createCookieJar, redirectMock } from "../support/next-mocks";

const mocks = vi.hoisted(() => ({ supabase: null as unknown, jar: null as unknown }));

vi.mock("next/navigation", () => ({ redirect: redirectMock }));
vi.mock("next/headers", () => ({ cookies: async () => (mocks.jar as { api: unknown }).api }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => mocks.supabase }));

const { requestPasswordReset, resetPassword, signIn, signOut } = await import("@/lib/auth/actions");

const ADMIN = { id: "11111111-1111-4111-8111-111111111111", email: "admin@dealkhoj.test" };
const STRONG = "Correct-Horse-42";

let jar: ReturnType<typeof createCookieJar>;
function use(supabase: FakeSupabase) {
  mocks.supabase = supabase;
  return supabase;
}

beforeEach(() => {
  redirectMock.mockClear();
  jar = createCookieJar();
  mocks.jar = jar;
});

describe("signIn", () => {
  it("redirects the admin to the dashboard", async () => {
    const supabase = use(createFakeSupabase({ user: ADMIN, role: "admin" }));
    const url = await captureRedirect(() =>
      signIn({ email: "ADMIN@dealkhoj.test", password: "pw" }),
    );
    expect(url).toBe("/admin/dashboard");
    expect(supabase.auth.signInWithPassword).toHaveBeenCalledWith({
      email: ADMIN.email,
      password: "pw",
    });
  });

  it("honours a safe ?next= admin path and ignores unsafe ones", async () => {
    use(createFakeSupabase({ user: ADMIN, role: "admin" }));
    expect(
      await captureRedirect(() =>
        signIn({ email: ADMIN.email, password: "pw" }, "/admin/products"),
      ),
    ).toBe("/admin/products");
    expect(
      await captureRedirect(() =>
        signIn({ email: ADMIN.email, password: "pw" }, "https://evil.example"),
      ),
    ).toBe("/admin/dashboard");
    expect(
      await captureRedirect(() => signIn({ email: ADMIN.email, password: "pw" }, "/shop")),
    ).toBe("/admin/dashboard");
  });

  it("rejects non-admin emails without contacting Supabase (no account discovery)", async () => {
    const supabase = use(createFakeSupabase({ user: ADMIN, role: "admin" }));
    const result = await signIn({ email: "intruder@example.com", password: "pw" });
    expect(result).toEqual({ ok: false, error: "Invalid email or password." });
    expect(supabase.auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it("returns the same message for a wrong password", async () => {
    const supabase = use(createFakeSupabase({ user: ADMIN, role: "admin" }));
    supabase.auth.signInWithPassword.mockResolvedValueOnce({
      data: { user: null },
      error: new AuthApiError("Invalid login credentials", 400, "invalid_credentials"),
    });
    expect(await signIn({ email: ADMIN.email, password: "wrong" })).toEqual({
      ok: false,
      error: "Invalid email or password.",
    });
  });

  it("signs out and refuses a correct password when the role is not admin", async () => {
    const supabase = use(createFakeSupabase({ user: ADMIN, role: "viewer" }));
    const result = await signIn({ email: ADMIN.email, password: "pw" });
    expect(result.ok).toBe(false);
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("reports rate limiting and network failures clearly", async () => {
    const supabase = use(createFakeSupabase({ user: ADMIN, role: "admin" }));
    supabase.auth.signInWithPassword.mockResolvedValueOnce({
      data: { user: null },
      error: new AuthApiError("Too many", 429, "over_request_rate_limit"),
    });
    expect(
      (await signIn({ email: ADMIN.email, password: "pw" })) as { error: string },
    ).toMatchObject({
      error: expect.stringMatching(/Too many attempts/),
    });

    supabase.auth.signInWithPassword.mockRejectedValueOnce(
      new AuthRetryableFetchError("fetch failed", 0),
    );
    expect(
      (await signIn({ email: ADMIN.email, password: "pw" })) as { error: string },
    ).toMatchObject({
      error: expect.stringMatching(/Can't reach/),
    });
  });

  it("validates input with Zod before anything else", async () => {
    const supabase = use(createFakeSupabase());
    const result = await signIn({ email: "nope", password: "" });
    expect(result).toMatchObject({
      ok: false,
      fieldErrors: { email: expect.any(Array), password: expect.any(Array) },
    });
    expect(supabase.auth.signInWithPassword).not.toHaveBeenCalled();
  });
});

describe("signOut", () => {
  it("signs out this device only and clears the recovery cookie", async () => {
    const supabase = use(createFakeSupabase({ user: ADMIN }));
    jar.store.set(RECOVERY_COOKIE, "x");
    expect(await captureRedirect(signOut)).toBe("/login?reason=signed_out");
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(jar.store.has(RECOVERY_COOKIE)).toBe(false);
  });
});

describe("requestPasswordReset", () => {
  it("sends the email only for the admin, with the confirm route as redirect", async () => {
    const supabase = use(createFakeSupabase());
    const result = await requestPasswordReset({ email: ADMIN.email });
    expect(result.ok).toBe(true);
    expect(supabase.auth.resetPasswordForEmail).toHaveBeenCalledWith(ADMIN.email, {
      redirectTo: "https://dealkhoj.test/auth/confirm?next=%2Freset-password",
    });
  });

  it("returns the identical response for unknown emails without sending anything", async () => {
    const supabase = use(createFakeSupabase());
    const admin = await requestPasswordReset({ email: ADMIN.email });
    const other = await requestPasswordReset({ email: "someone@example.com" });
    expect(other).toEqual(admin);
    expect(supabase.auth.resetPasswordForEmail).toHaveBeenCalledTimes(1);
  });

  it("surfaces email rate limits", async () => {
    const supabase = use(createFakeSupabase());
    supabase.auth.resetPasswordForEmail.mockResolvedValueOnce({
      data: {},
      error: new AuthApiError("rate", 429, "over_email_send_rate_limit"),
    });
    expect(await requestPasswordReset({ email: ADMIN.email })).toMatchObject({ ok: false });
  });
});

describe("resetPassword", () => {
  const input = { password: STRONG, confirmPassword: STRONG };

  it("refuses a signed-in session without the recovery cookie (stolen session protection)", async () => {
    const supabase = use(createFakeSupabase({ user: ADMIN, role: "admin" }));
    const result = await resetPassword(input);
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/expired/) });
    expect(supabase.auth.updateUser).not.toHaveBeenCalled();
  });

  it("refuses a recovery cookie issued for a different user", async () => {
    const supabase = use(createFakeSupabase({ user: ADMIN }));
    jar.store.set(
      RECOVERY_COOKIE,
      createRecoveryToken("22222222-2222-4222-8222-222222222222", process.env.SUPABASE_SECRET_KEY!)
        .value,
    );
    expect((await resetPassword(input)).ok).toBe(false);
    expect(supabase.auth.updateUser).not.toHaveBeenCalled();
  });

  it("refuses without a session", async () => {
    use(createFakeSupabase({ user: null }));
    expect((await resetPassword(input)).ok).toBe(false);
  });

  it("updates the password, revokes all sessions and redirects to login", async () => {
    const supabase = use(createFakeSupabase({ user: ADMIN }));
    jar.store.set(
      RECOVERY_COOKIE,
      createRecoveryToken(ADMIN.id, process.env.SUPABASE_SECRET_KEY!).value,
    );
    expect(await captureRedirect(() => resetPassword(input))).toBe(
      "/login?reason=password_updated",
    );
    expect(supabase.auth.updateUser).toHaveBeenCalledWith({ password: STRONG });
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: "global" });
    expect(jar.store.has(RECOVERY_COOKIE)).toBe(false);
  });

  it("rejects weak passwords server-side even if the client is bypassed", async () => {
    const supabase = use(createFakeSupabase({ user: ADMIN }));
    jar.store.set(
      RECOVERY_COOKIE,
      createRecoveryToken(ADMIN.id, process.env.SUPABASE_SECRET_KEY!).value,
    );
    expect((await resetPassword({ password: "weak", confirmPassword: "weak" })).ok).toBe(false);
    expect(supabase.auth.updateUser).not.toHaveBeenCalled();
  });

  it("maps same_password errors", async () => {
    const supabase = use(createFakeSupabase({ user: ADMIN }));
    jar.store.set(
      RECOVERY_COOKIE,
      createRecoveryToken(ADMIN.id, process.env.SUPABASE_SECRET_KEY!).value,
    );
    supabase.auth.updateUser.mockResolvedValueOnce({
      data: {},
      error: new AuthApiError("same", 422, "same_password"),
    });
    expect(await resetPassword(input)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/different/),
    });
  });
});
