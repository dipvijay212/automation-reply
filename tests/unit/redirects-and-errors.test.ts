import { AuthApiError, AuthRetryableFetchError } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { AUTH_MESSAGES, authErrorMessage, isTransientAuthError } from "@/lib/auth/errors";
import { callAction, NETWORK_ERROR_MESSAGE } from "@/lib/utils/call-action";
import { safeRedirectPath } from "@/lib/utils/url";

describe("safeRedirectPath (open-redirect protection)", () => {
  it.each([
    ["https://evil.example/admin", "/fallback"],
    ["//evil.example", "/fallback"],
    ["/\\evil.example", "/fallback"],
    ["javascript:alert(1)", "/fallback"],
    ["", "/fallback"],
    [null, "/fallback"],
    ["/admin/products?x=1", "/admin/products?x=1"],
  ])("%s -> %s", (input, expected) => {
    expect(safeRedirectPath(input, "/fallback")).toBe(expected);
  });
});

describe("authErrorMessage", () => {
  const apiError = (code: string, status = 400) =>
    new AuthApiError("raw server text", status, code);

  it("maps known codes to safe messages and never leaks raw text", () => {
    expect(authErrorMessage(apiError("invalid_credentials"))).toBe(
      AUTH_MESSAGES.invalidCredentials,
    );
    expect(authErrorMessage(apiError("over_request_rate_limit", 429))).toBe(
      AUTH_MESSAGES.rateLimited,
    );
    expect(authErrorMessage(apiError("over_email_send_rate_limit", 429))).toBe(
      AUTH_MESSAGES.emailRateLimited,
    );
    expect(authErrorMessage(apiError("same_password", 422))).toBe(AUTH_MESSAGES.samePassword);
    expect(authErrorMessage(apiError("session_expired", 403))).toBe(AUTH_MESSAGES.sessionExpired);
    expect(authErrorMessage(apiError("something_new"))).not.toContain("raw server text");
  });

  it("detects network failures", () => {
    const networkError = new AuthRetryableFetchError("fetch failed", 0);
    expect(authErrorMessage(networkError)).toBe(AUTH_MESSAGES.network);
    expect(isTransientAuthError(networkError)).toBe(true);
    expect(isTransientAuthError(apiError("unexpected_failure", 503))).toBe(true);
    expect(isTransientAuthError(apiError("invalid_credentials"))).toBe(false);
  });
});

describe("callAction (client-side action wrapper)", () => {
  it("turns a failed request into a network error result", async () => {
    const result = await callAction(() => Promise.reject(new TypeError("Failed to fetch")));
    expect(result).toEqual({ ok: false, error: NETWORK_ERROR_MESSAGE });
  });

  it("re-throws Next.js redirects so navigation still happens", async () => {
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), {
      digest: "NEXT_REDIRECT;replace;/admin;307;",
    });
    await expect(callAction(() => Promise.reject(redirect))).rejects.toBe(redirect);
  });

  it("passes results through", async () => {
    await expect(callAction(async () => ({ ok: false as const, error: "x" }))).resolves.toEqual({
      ok: false,
      error: "x",
    });
  });
});
