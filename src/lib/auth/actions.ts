"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { ADMIN_HOME, routes } from "@/lib/constants/routes";
import { getSiteUrl } from "@/lib/env/client";
import { getServerEnv } from "@/lib/env/server";
import { createClient } from "@/lib/supabase/server";
import { safeRedirectPath } from "@/lib/utils/url";
import {
  forgotPasswordSchema,
  loginSchema,
  resetPasswordSchema,
  type ForgotPasswordInput,
  type LoginInput,
  type ResetPasswordInput,
} from "@/lib/validations/auth";
import type { ActionResult } from "@/types/action";

import { AUTH_MESSAGES, authErrorMessage, isTransientAuthError } from "./errors";
import { clearRecoveryCookie, hasValidRecoveryCookie } from "./recovery-cookie";

function validationError(error: z.ZodError): ActionResult<never> {
  return {
    ok: false,
    error: "Please fix the highlighted fields.",
    fieldErrors: z.flattenError(error).fieldErrors,
  };
}

// -----------------------------------------------------------------------------
// Sign in
// -----------------------------------------------------------------------------
export async function signIn(input: LoginInput, next?: string): Promise<ActionResult> {
  const parsed = loginSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);

  // Non-admin emails are rejected before contacting Supabase, with the same
  // message as a wrong password, so the admin address cannot be discovered.
  if (parsed.data.email !== getServerEnv().ADMIN_EMAIL) {
    return { ok: false, error: AUTH_MESSAGES.invalidCredentials };
  }

  const supabase = await createClient();
  let userId: string;
  try {
    const { data, error } = await supabase.auth.signInWithPassword(parsed.data);
    if (error || !data.user)
      return { ok: false, error: authErrorMessage(error, AUTH_MESSAGES.invalidCredentials) };
    userId = data.user.id;
  } catch (error) {
    return { ok: false, error: authErrorMessage(error) };
  }

  // Correct password: now require the database admin role that RLS enforces.
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", userId)
    .maybeSingle();

  if (profileError || profile?.role !== "admin") {
    await supabase.auth.signOut({ scope: "local" });
    return {
      ok: false,
      error: profileError
        ? "Signed in, but the database is not ready. Apply the Supabase migrations first."
        : "This account is not an administrator. Ask the owner to provision it (see README).",
    };
  }

  const destination = safeRedirectPath(next, ADMIN_HOME);
  redirect(destination.startsWith(routes.admin.root) ? destination : ADMIN_HOME);
}

// -----------------------------------------------------------------------------
// Sign out (this device only)
// -----------------------------------------------------------------------------
export async function signOut(): Promise<void> {
  const supabase = await createClient();
  try {
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // Local cookies are cleared even if the network call fails.
  }
  await clearRecoveryCookie();
  redirect(`${routes.login}?reason=signed_out`);
}

// -----------------------------------------------------------------------------
// Forgot password
// -----------------------------------------------------------------------------
const RESET_SENT_MESSAGE =
  "If that address belongs to an administrator, a reset link is on its way. It expires in 1 hour.";

export async function requestPasswordReset(input: ForgotPasswordInput): Promise<ActionResult> {
  const parsed = forgotPasswordSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);

  // Only the admin can sign in, so only the admin gets emails. Everyone else
  // receives the same response, which prevents account discovery and stops
  // the form being used to spam other users' inboxes.
  if (parsed.data.email !== getServerEnv().ADMIN_EMAIL) {
    return { ok: true, data: undefined, message: RESET_SENT_MESSAGE };
  }

  const supabase = await createClient();
  try {
    const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
      redirectTo: `${getSiteUrl()}${routes.authConfirm}?next=${encodeURIComponent(routes.resetPassword)}`,
    });
    if (error) {
      if (
        isTransientAuthError(error) ||
        error.code === "over_email_send_rate_limit" ||
        error.status === 429
      ) {
        return { ok: false, error: authErrorMessage(error) };
      }
      console.error("[auth] resetPasswordForEmail failed", error.code ?? error.message);
    }
  } catch (error) {
    return { ok: false, error: authErrorMessage(error) };
  }

  return { ok: true, data: undefined, message: RESET_SENT_MESSAGE };
}

// -----------------------------------------------------------------------------
// Reset password (requires a session AND the recovery cookie from the email link)
// -----------------------------------------------------------------------------
export async function resetPassword(input: ResetPasswordInput): Promise<ActionResult> {
  const parsed = resetPasswordSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;

  if (!userId || !(await hasValidRecoveryCookie(userId))) {
    return {
      ok: false,
      error: "This reset link has expired or was opened in a different browser. Request a new one.",
    };
  }

  try {
    const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
    if (error) return { ok: false, error: authErrorMessage(error) };
  } catch (error) {
    return { ok: false, error: authErrorMessage(error) };
  }

  // Revoke every session (including any an attacker might hold), then require
  // a fresh sign-in with the new password.
  await clearRecoveryCookie();
  try {
    await supabase.auth.signOut({ scope: "global" });
  } catch {
    await supabase.auth.signOut({ scope: "local" });
  }
  redirect(`${routes.login}?reason=password_updated`);
}
