import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Verifies Meta's `X-Hub-Signature-256` header: an HMAC-SHA256 of the raw
 * request body keyed with the app secret, formatted as `sha256=<hex>`.
 * Must be computed over the exact raw body, before JSON parsing.
 */
export function verifyMetaSignature(
  rawBody: string,
  signatureHeader: string | null,
  appSecret: string,
): boolean {
  if (!signatureHeader?.startsWith("sha256=")) return false;

  const received = Buffer.from(signatureHeader.slice("sha256=".length), "hex");
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest();

  return received.length === expected.length && timingSafeEqual(received, expected);
}

/**
 * Handles Meta's webhook verification handshake (GET with `hub.mode`,
 * `hub.verify_token` and `hub.challenge`). Returns the challenge to echo back
 * when the token matches, otherwise null.
 */
export function resolveVerificationChallenge(
  searchParams: URLSearchParams,
  expectedToken: string,
): string | null {
  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token");
  const challenge = searchParams.get("hub.challenge");

  if (mode !== "subscribe" || !token || !challenge) return null;

  const a = Buffer.from(token);
  const b = Buffer.from(expectedToken);
  return a.length === b.length && timingSafeEqual(a, b) ? challenge : null;
}
