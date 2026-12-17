/**
 * Pure authorization decision, separated from I/O so it can be unit tested.
 */
export type AdminSession = { userId: string; email: string };

export type AuthStatus =
  | { kind: "anonymous" }
  | { kind: "forbidden"; userId: string; email: string | null; reason: ForbiddenReason }
  | { kind: "admin"; session: AdminSession };

export type ForbiddenReason = "email_not_allowed" | "role_not_admin";

export function resolveAuthStatus(
  input:
    | { userId: null }
    | { userId: string; email: string | null; role: string | null; adminEmail: string },
): AuthStatus {
  if (!input.userId) return { kind: "anonymous" };

  const email = input.email?.toLowerCase() ?? null;
  if (!email || email !== input.adminEmail.toLowerCase()) {
    return { kind: "forbidden", userId: input.userId, email, reason: "email_not_allowed" };
  }
  if (input.role !== "admin") {
    return { kind: "forbidden", userId: input.userId, email, reason: "role_not_admin" };
  }
  return { kind: "admin", session: { userId: input.userId, email } };
}
