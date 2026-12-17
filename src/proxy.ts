import type { NextRequest } from "next/server";

import { updateSession } from "@/lib/supabase/proxy";

/**
 * Next.js 16 Proxy (formerly Middleware). Refreshes the Supabase session
 * cookie and performs optimistic redirects. It is NOT the security boundary:
 * the DAL (`requireAdmin`) and database RLS enforce authorization.
 */
export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: ["/admin/:path*", "/login", "/forgot-password", "/reset-password", "/unauthorized"],
};
