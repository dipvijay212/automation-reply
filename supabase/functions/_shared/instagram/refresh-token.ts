import { checkConnection, isExpired, requireAnyConnection } from "./health.ts";
import { AppError, adminPost, failure, reply, requireCron } from "./http.ts";
import type { Deps } from "./types.ts";

/**
 * POST, called two ways:
 *   Supabase Cron, with x-cron-secret: validates the token and account on Meta
 *   the admin, with their JWT: verifies token validity and connection health
 *
 * Unified Login System User tokens do not use legacy Instagram Login's
 * ig_refresh_token endpoint; daily runs validate token health via /debug_token
 * and /{ig-user-id}.
 */
export async function handleRefreshToken(request: Request, deps: Deps): Promise<Response> {
  if (!request.headers.has("x-cron-secret")) {
    return adminPost(request, deps, async () => {
      const connection = await requireAnyConnection(deps);
      if (isExpired(deps, connection)) {
        throw new AppError(409, "The token has expired. Connect the account again");
      }
      const { health, error } = await checkConnection(deps, connection);
      return {
        systemUser: connection.expiresAt === null,
        expiresAt: connection.expiresAt,
        health,
        error,
      };
    });
  }

  try {
    requireCron(request, deps);
    const connection = await deps.store.getConnection();
    if (!connection) return reply({ ok: true, data: { connected: false } });

    const { health } = await checkConnection(deps, connection);
    return reply({
      ok: true,
      data: {
        connected: true,
        refreshed: false,
        systemUser: connection.expiresAt === null,
        health,
      },
    });
  } catch (error) {
    return failure(error);
  }
}
