/**
 * Standard return type for Server Actions and service functions.
 * Never throw across the server/client boundary for expected failures:
 * return `{ ok: false }` with a user-safe message instead.
 */
export type ActionResult<T = void> =
  | { ok: true; data: T; message?: string }
  | { ok: false; error: string; fieldErrors?: Record<string, string[] | undefined> };
