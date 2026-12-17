import { type ReactNode } from "react";

import { requireAdmin } from "@/lib/auth/dal";

/**
 * Renders children only for the verified admin; otherwise redirects to login.
 * Reads cookies, so it must sit inside `<Suspense>`.
 *
 * Layouts and pages render in parallel, so this is not a substitute for
 * calling `requireAdmin()` in every page, Server Action and Route Handler that
 * touches private data.
 */
export async function AdminGate({ children }: { children: ReactNode }) {
  await requireAdmin();
  return children;
}
