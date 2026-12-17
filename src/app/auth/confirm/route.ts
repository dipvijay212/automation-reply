import { type EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";

import { issueRecoveryCookie } from "@/lib/auth/recovery-cookie";
import { routes } from "@/lib/constants/routes";
import { createClient } from "@/lib/supabase/server";
import { safeRedirectPath } from "@/lib/utils/url";

/**
 * Landing route for Supabase Auth email links (password recovery).
 *
 * Supports both link styles:
 *  - `?token_hash=…&type=recovery` (recommended; works on any device, needs
 *    the email template change described in the README), and
 *  - `?code=…` (PKCE; default template, same browser that requested it).
 *
 * On success the visitor has a session plus a signed recovery cookie that
 * the reset page requires. Failures go back to /forgot-password with a
 * reason, never to an error stack.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  const code = searchParams.get("code");
  const next = safeRedirectPath(searchParams.get("next"), routes.resetPassword);

  const fail = (reason: "link_invalid" | "link_expired") =>
    NextResponse.redirect(new URL(`${routes.forgotPassword}?error=${reason}`, request.url));

  // Supabase redirects here with ?error=… when its own verification failed.
  if (searchParams.get("error")) {
    return fail(searchParams.get("error_code") === "otp_expired" ? "link_expired" : "link_invalid");
  }

  const supabase = await createClient();
  let userId: string | undefined;

  try {
    if (tokenHash && type === "recovery") {
      const { data, error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
      if (error) return fail(error.code === "otp_expired" ? "link_expired" : "link_invalid");
      userId = data.user?.id;
    } else if (code) {
      const { data, error } = await supabase.auth.exchangeCodeForSession(code);
      if (error) return fail("link_invalid");
      userId = data.user?.id;
    }
  } catch {
    return fail("link_invalid");
  }

  if (!userId) return fail("link_invalid");

  // Only password recovery is handled here; never forward elsewhere with the cookie.
  if (next !== routes.resetPassword) return fail("link_invalid");

  await issueRecoveryCookie(userId);
  return NextResponse.redirect(new URL(next, request.url));
}
