import { checkConnection, isExpired, requireAnyConnection, watched } from "./health.ts";
import { AppError, adminPost, failure, reply, requireCron } from "./http.ts";
import type { Connection, Deps } from "./types.ts";

const DAY = 24 * 60 * 60 * 1000;
/** Daily runs start this long before expiry, leaving many retries. */
const REFRESH_BEFORE = 30 * DAY;

/**
 * POST, called two ways:
 *   Supabase Cron, with x-cron-secret: refresh when due, then check the account
 *   the admin, with their JWT: refresh now
 */
export async function handleRefreshToken(request: Request, deps: Deps): Promise<Response> {
  if (!request.headers.has("x-cron-secret")) {
    return adminPost(request, deps, async () => {
      const connection = await requireAnyConnection(deps);
      if (isExpired(deps, connection)) {
        throw new AppError(409, "The token has expired and can't be extended. Connect again");
      }
      if (age(deps, connection) < DAY) {
        throw new AppError(409, "Meta only refreshes tokens that are at least 24 hours old");
      }
      return { expiresAt: await refresh(deps, connection) };
    });
  }

  try {
    requireCron(request, deps);
    let connection = await deps.store.getConnection();
    if (!connection) return reply({ ok: true, data: { connected: false } });
    let refreshed = false;
    if (
      !isExpired(deps, connection) &&
      age(deps, connection) >= DAY &&
      new Date(connection.expiresAt!).getTime() - deps.now().getTime() < REFRESH_BEFORE
    ) {
      await refresh(deps, connection);
      refreshed = true;
      connection = await deps.store.getConnection();
      if (!connection) return reply({ ok: true, data: { connected: false } });
    }
    const { health } = await checkConnection(deps, connection);
    return reply({ ok: true, data: { connected: true, refreshed, health } });
  } catch (error) {
    return failure(error);
  }
}

const age = (deps: Deps, connection: Connection) =>
  connection.refreshedAt
    ? deps.now().getTime() - new Date(connection.refreshedAt).getTime()
    : Infinity;

async function refresh(deps: Deps, connection: Connection): Promise<string> {
  const token = await watched(deps, connection, () => deps.meta.refresh(connection.accessToken));
  const expiresAt = new Date(deps.now().getTime() + token.expiresInSeconds * 1000).toISOString();
  if (!(await deps.store.saveToken(connection.connectionId, token.accessToken, expiresAt))) {
    throw new AppError(409, "The connection changed meanwhile. Reload the page");
  }
  return expiresAt;
}
