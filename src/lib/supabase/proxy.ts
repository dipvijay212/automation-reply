import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { getPublicEnv } from "@/lib/env/client";
import { ADMIN_HOME, AUTH_PAGES, PROTECTED_PREFIXES, routes } from "@/lib/constants/routes";
import type { Database } from "@/types/database";

/** Supabase SSR stores the session in `sb-<project-ref>-auth-token` (possibly chunked .0, .1). */
function hasAuthCookie(request: NextRequest) {
  return request.cookies.getAll().some(({ name }) => /^sb-.+-auth-token(\.\d+)?$/.test(name));
}

function matchesPrefix(pathname: string, prefixes: readonly string[]) {
  return prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/**
 * Refreshes the Supabase session cookie and performs an *optimistic* auth
 * redirect. The authoritative admin check lives in `lib/auth/dal.ts`.
 */
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });
  let authHeaders: Record<string, string> = {};
  const env = getPublicEnv();

  const supabase = createServerClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
          authHeaders = { ...authHeaders, ...headers };
          for (const [key, value] of Object.entries(authHeaders)) response.headers.set(key, value);
        },
      },
    },
  );

  // Do not add logic between client creation and getClaims(): it refreshes
  // the token and validates the JWT signature.
  const { data } = await supabase.auth.getClaims();
  const isSignedIn = Boolean(data?.claims?.sub);
  const { pathname, search } = request.nextUrl;

  const redirectTo = (path: string) => {
    const redirect = NextResponse.redirect(new URL(path, request.url));
    // Preserve refreshed auth cookies on the redirect response.
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
    for (const [key, value] of Object.entries(authHeaders)) redirect.headers.set(key, value);
    return redirect;
  };

  if (!isSignedIn && matchesPrefix(pathname, PROTECTED_PREFIXES)) {
    const params = new URLSearchParams({ next: `${pathname}${search}` });
    // An auth cookie that no longer yields a valid session means it expired
    // (or was revoked), as opposed to a first visit.
    if (hasAuthCookie(request)) params.set("reason", "session_expired");
    return redirectTo(`${routes.login}?${params.toString()}`);
  }

  if (isSignedIn && matchesPrefix(pathname, AUTH_PAGES)) {
    return redirectTo(ADMIN_HOME);
  }

  return response;
}
