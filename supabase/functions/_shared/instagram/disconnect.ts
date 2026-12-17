import { adminPost } from "./http.ts";
import type { Deps } from "./types.ts";

/**
 * POST {}, admin only: delete the token and stop everything that uses it.
 * Works without Meta, so a broken connection can always be removed. Meta
 * documents no call to revoke access for Instagram Login: the account owner
 * does that in Instagram's settings.
 */
export function handleDisconnect(request: Request, deps: Deps): Promise<Response> {
  return adminPost(request, deps, async () => ({ disconnected: await deps.store.disconnect() }));
}
