import { MetaApiError, MetaNoAnswerError, REQUIRED_PERMISSIONS } from "./meta.ts";
import type { Connection, Deps } from "./types.ts";

// No CORS headers: these functions are called by the Next.js server, by Meta,
// or by a browser navigation, never by browser scripts.
export function reply(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** An expected failure whose message is safe to show to the admin. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Runs an admin-only POST and turns failures into JSON errors. */
export async function adminPost(
  request: Request,
  deps: Deps,
  run: (input: Record<string, unknown>, userId: string) => Promise<unknown>,
): Promise<Response> {
  try {
    if (request.method !== "POST") throw new AppError(405, "Use POST");
    const jwt = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
    const userId = jwt ? await deps.store.getAdminId(jwt) : null;
    if (!userId) throw new AppError(401, "Only the admin can do this");
    const input: unknown = await request.json().catch(() => null);
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
      throw new AppError(400, "Send a JSON object");
    }
    return reply({ ok: true, data: await run(input as Record<string, unknown>, userId) });
  } catch (error) {
    return failure(error);
  }
}

export function failure(error: unknown): Response {
  if (error instanceof AppError) return reply({ ok: false, error: error.message }, error.status);
  if (error instanceof MetaApiError) {
    console.error("[instagram] Meta error", JSON.stringify(error.details));
    return reply({ ok: false, error: describe(error), meta: error.details }, 502);
  }
  if (error instanceof MetaNoAnswerError) {
    console.error("[instagram]", error.message);
    return reply({ ok: false, error: `${error.message}. Try again.` }, 502);
  }
  console.error("[instagram] unexpected", error instanceof Error ? error.message : "unknown");
  return reply({ ok: false, error: "Something went wrong. Check the function logs." }, 500);
}

/** 80002 is the Instagram limit per account; the others are app and user limits. */
export const isRateLimit = ({ details }: MetaApiError) =>
  details.httpStatus === 429 || [4, 17, 32, 341, 613, 80002].includes(details.code ?? 0);

/**
 * Codes 10 and 200 to 299 mean a missing permission or access level, except
 * for these code 10 subcodes: outside the messaging window, or another app
 * handles the conversation.
 */
export const isPermissionError = ({ details: { code = 0, subcode = 0 } }: MetaApiError) =>
  code === 10
    ? ![2534022, 2018278, 2018065, 2018300].includes(subcode)
    : code === 3 || (code >= 200 && code <= 299);

/** Meta's own message, plus what it usually means for this setup. */
export function describe(error: MetaApiError): string {
  const { code, message } = error.details;
  const said = `Meta refused the request: ${message}`;
  if (code === 190) return `${said} Connect the account again.`;
  if (isPermissionError(error)) {
    return `${said} This is a permission or access-level problem: check the permissions, the account's role on the app, and App Review.`;
  }
  if (isRateLimit(error)) {
    return `${said} This is a rate limit: wait before trying again.`;
  }
  return said;
}

/** Throws unless the request is a POST with the shared x-cron-secret. */
export function requireCron(request: Request, deps: Deps): void {
  const expected = deps.config.cronSecret;
  const received = request.headers.get("x-cron-secret") ?? "";
  if (request.method !== "POST") throw new AppError(405, "Use POST");
  if (!expected || !safeEqual(received, expected)) throw new AppError(401, "Wrong cron secret");
}

/** The saved connection, refusing expired tokens and missing permissions. */
export async function requireConnection(deps: Deps): Promise<Connection> {
  const connection = await deps.store.getConnection();
  if (!connection) throw new AppError(409, "Connect the Instagram account first");
  if (!connection.expiresAt || new Date(connection.expiresAt) <= deps.now()) {
    throw new AppError(409, "The Instagram token has expired. Connect the account again");
  }
  if (connection.health === "token_invalid") {
    throw new AppError(
      409,
      "Instagram no longer accepts this connection. Connect the account again",
    );
  }
  const missing = REQUIRED_PERMISSIONS.filter((p) => !connection.permissions.includes(p));
  if (missing.length > 0) {
    throw new AppError(409, `Instagram didn't grant ${missing.join(", ")}. Connect again`);
  }
  return connection;
}

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

export async function sha256(text: string): Promise<string> {
  return toHex(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))),
  );
}

export function randomToken(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}

/** Compares without leaking, through timing, where two strings differ. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function hmacSha256(secret: string, body: Uint8Array<ArrayBuffer>): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return toHex(new Uint8Array(await crypto.subtle.sign("HMAC", key, body)));
}
