import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Signed proof that the current browser completed a password-recovery email
 * link. Pure functions (no Next.js imports) so they can be unit tested.
 *
 * Format: `<userId>.<expiresAtMs>.<hex HMAC-SHA256>`.
 *
 * Why: a Supabase session alone does not tell us it came from a recovery
 * link (the JWT has no "recovery" AMR). Without this, anyone holding a stolen
 * session cookie could set a new admin password and lock the owner out.
 */
export const RECOVERY_COOKIE = "dk_recovery";
export const RECOVERY_TTL_MS = 15 * 60 * 1000;

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(`dealkhoj:recovery:${payload}`).digest("hex");
}

export function createRecoveryToken(
  userId: string,
  secret: string,
  now: number = Date.now(),
): { value: string; expiresAt: number } {
  const expiresAt = now + RECOVERY_TTL_MS;
  const payload = `${userId}.${expiresAt}`;
  return { value: `${payload}.${sign(payload, secret)}`, expiresAt };
}

/** True when the token is authentic, unexpired and belongs to `userId`. */
export function verifyRecoveryToken(
  token: string | undefined,
  userId: string,
  secret: string,
  now: number = Date.now(),
): boolean {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [tokenUserId, expiresAtRaw, signature] = parts as [string, string, string];

  const expected = Buffer.from(sign(`${tokenUserId}.${expiresAtRaw}`, secret), "hex");
  const received = Buffer.from(signature, "hex");
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) return false;

  const expiresAt = Number(expiresAtRaw);
  return tokenUserId === userId && Number.isFinite(expiresAt) && expiresAt > now;
}
