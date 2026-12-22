import "server-only";

import { io } from "next/cache";
import { redirect } from "next/navigation";
import { cache } from "react";

import { routes } from "@/lib/constants/routes";
import { getServerEnv } from "@/lib/env/server";
import { createClient } from "@/lib/supabase/server";

import { isTransientAuthError } from "./errors";
import { resolveAuthStatus, type AuthStatus } from "./status";

export type { AdminSession, AuthStatus } from "./status";

/**
 * Data Access Layer: the authoritative, server-side authorization check.
 *
 * The admin is a user for whom ALL of these hold:
 *   1. the JWT is valid (`getClaims` verifies its signature, refreshing if needed),
 *   2. the email matches ADMIN_EMAIL (app-level allowlist),
 *   3. `profiles.role = 'admin'` (the same rule every RLS policy enforces).
 *
 * Role never comes from user-editable JWT metadata. Memoised per request.
 * Transient failures (network, Supabase down) throw, so the error boundary
 * shows "try again" instead of wrongly signing the admin out.
 */
export const getAuthStatus = cache(async (): Promise<AuthStatus> => {
  // With Cache Components + Partial Prefetching, cookies() can resolve during
  // runtime prerendering, before Supabase's getClaims() calls Date.now().
  await io();
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error && isTransientAuthError(error)) {
    throw new Error("Authentication service is unreachable.", { cause: error });
  }

  const userId = data?.claims?.sub;
  if (error || !userId) return resolveAuthStatus({ userId: null });

  const email = typeof data.claims.email === "string" ? data.claims.email : null;

  const profile = await supabase.from("profiles").select("role").eq("id", userId).maybeSingle();
  if (profile.error) {
    throw new Error("Could not load the user profile.", { cause: profile.error });
  }

  return resolveAuthStatus({
    userId,
    email,
    role: profile.data?.role ?? null,
    adminEmail: getServerEnv().ADMIN_EMAIL,
  });
});

/** The admin session, or null for anonymous and non-admin users. */
export async function getAdminSession() {
  const status = await getAuthStatus();
  return status.kind === "admin" ? status.session : null;
}

/**
 * Use at the top of every admin page, Server Action and Route Handler that
 * touches private data. Anonymous → login; signed-in non-admin → /unauthorized.
 */
export async function requireAdmin() {
  const status = await getAuthStatus();
  if (status.kind === "anonymous") redirect(`${routes.login}?reason=session_expired`);
  if (status.kind === "forbidden") redirect(routes.unauthorized);
  return status.session;
}
