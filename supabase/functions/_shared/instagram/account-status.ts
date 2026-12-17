import { checkConnection, requireAnyConnection } from "./health.ts";
import { adminPost } from "./http.ts";
import type { Deps } from "./types.ts";

/** POST {}, admin only: ask Meta whether the connection still works. */
export function handleAccountStatus(request: Request, deps: Deps): Promise<Response> {
  return adminPost(request, deps, async () =>
    checkConnection(deps, await requireAnyConnection(deps)),
  );
}
