import { AppError, describe, isPermissionError } from "./http.ts";
import { MetaApiError, MetaNoAnswerError } from "./meta.ts";
import type { Connection, Deps } from "./types.ts";

export type Health = "ok" | "unreachable" | "permission_denied" | "token_invalid";

/**
 * Graph API error code 190 = token expired, revoked or malformed. Errors about
 * neither the token nor permissions say nothing about the connection.
 */
export function classify(error: unknown): Exclude<Health, "ok"> {
  if (!(error instanceof MetaApiError)) return "unreachable";
  if (error.details.code === 190) return "token_invalid";
  return isPermissionError(error) ? "permission_denied" : "unreachable";
}

/** Runs an action and remembers when Meta refuses the token or a permission. */
export async function watched<T>(
  deps: Deps,
  connection: Connection,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof MetaApiError) {
      const kind = classify(error);
      if (kind === "token_invalid") {
        await deps.store.recordHealth(connection.connectionId, {
          health: kind,
          error: describe(error),
        });
      } else if (kind === "permission_denied") {
        await deps.store.recordPermissionError(connection.connectionId, describe(error));
      }
    }
    throw error;
  }
}

/** Asks Meta for the account and stores the answer, good or bad. */
export async function checkConnection(
  deps: Deps,
  connection: Connection,
): Promise<{ health: Health; error: string | null }> {
  const record = async (health: Exclude<Health, "ok">, error: string) => {
    await deps.store.recordHealth(connection.connectionId, { health, error });
    return { health, error };
  };
  if (isExpired(deps, connection)) {
    return record("token_invalid", "The token has expired. Connect the account again.");
  }

  let account;
  try {
    account = await deps.meta.getAccount(connection.accessToken);
  } catch (error) {
    if (error instanceof MetaApiError) return record(classify(error), describe(error));
    if (error instanceof MetaNoAnswerError) return record("unreachable", `${error.message}.`);
    throw error;
  }
  if (account.igUserId !== connection.igUserId) {
    return record("token_invalid", "Meta returned a different account. Connect again.");
  }
  await deps.store.recordHealth(connection.connectionId, { health: "ok", error: null, account });
  return { health: "ok", error: null };
}

export const isExpired = (deps: Deps, connection: Connection) =>
  !connection.expiresAt || new Date(connection.expiresAt) <= deps.now();

export async function requireAnyConnection(deps: Deps): Promise<Connection> {
  const connection = await deps.store.getConnection();
  if (!connection) throw new AppError(409, "Connect the Instagram account first");
  return connection;
}
