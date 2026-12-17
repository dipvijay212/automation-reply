import { watched } from "./health.ts";
import { AppError, adminPost, describe, isRateLimit, requireConnection } from "./http.ts";
import { MetaApiError, MetaNoAnswerError, type MediaPage } from "./meta.ts";
import type { Connection, Deps, MediaSyncResult } from "./types.ts";

const MINUTE = 60 * 1000;
const PAGE_SIZE = 100;
/** Stop well before the function's own time limit, so the result is recorded. */
const MAX_DURATION = 100 * 1000;
/** Leave part of Meta's hourly allowance for replies and account checks. */
const MAX_USED_PERCENT = 80;
/** Meta lists at most the newest 10,000 posts. */
const META_MEDIA_LIMIT = 10_000;

const BLOCKED: Record<string, (retryAt: string | null) => string> = {
  running: () => "A sync is already running",
  rate_limited: (at) => `Meta's rate limit was reached. Try again ${minutes(at)}`,
  recent: () => "The posts were synced less than a minute ago",
};
const minutes = (at: string | null) =>
  at
    ? `in about ${Math.max(1, Math.ceil((Date.parse(at) - Date.now()) / MINUTE))} minutes`
    : "later";

/** POST {}, admin only: starts a sync and answers at once. Progress is in the database. */
export function handleSyncMedia(request: Request, deps: Deps): Promise<Response> {
  return adminPost(request, deps, async (_input, userId) => {
    const connection = await requireConnection(deps);
    const { runId, blocked, retryAt } = await deps.store.beginMediaSync(
      connection.accountId,
      userId,
    );
    if (!runId) {
      throw new AppError(
        blocked === "rate_limited" ? 429 : 409,
        BLOCKED[blocked ?? ""]?.(retryAt) ?? "The sync couldn't start",
      );
    }
    deps.background(syncMedia(deps, connection, runId));
    return { started: true };
  });
}

/** First page with every field, or without the ones Meta refuses (code 100). */
export async function firstMediaPage(
  deps: Deps,
  connection: Connection,
  limit: number,
): Promise<{ page: MediaPage; allFields: boolean }> {
  const get = (allFields: boolean) =>
    deps.meta.getMediaPage(connection.igUserId, connection.accessToken, { limit, allFields });
  try {
    return { page: await get(true), allFields: true };
  } catch (error) {
    if (!(error instanceof MetaApiError) || error.details.code !== 100) throw error;
    return { page: await get(false), allFields: false };
  }
}

/** Reads every page and saves each one as it arrives. Never throws. */
export async function syncMedia(deps: Deps, connection: Connection, runId: string): Promise<void> {
  const { store, meta } = deps;
  const { accountId, igUserId, accessToken } = connection;
  const startedAt = deps.now().getTime();
  const inMinutes = (n: number) => new Date(deps.now().getTime() + n * MINUTE).toISOString();
  let captionsAvailable = true;
  let fetched = 0;
  let skipped = 0;
  let oldest: string | null = null;

  const finish = (
    status: MediaSyncResult["status"],
    error: string | null,
    extra: Partial<MediaSyncResult> = {},
  ) =>
    store.finishMediaSync(runId, {
      status,
      error,
      retryAt: null,
      captionsAvailable,
      markMissing: false,
      coversFrom: null,
      ...extra,
    });

  try {
    const first = await watched(deps, connection, () =>
      firstMediaPage(deps, connection, PAGE_SIZE),
    );
    captionsAvailable = first.allFields;
    let page = first.page;
    const cursors = new Set<string>();

    while (true) {
      if (page.items.length > 0) {
        if (!(await store.saveMedia(accountId, runId, page.items, captionsAvailable))) {
          return await finish("failed", "The sync was replaced or Instagram was disconnected.");
        }
      }
      fetched += page.items.length;
      skipped += page.skipped;
      for (const { published_at } of page.items) {
        if (published_at && (!oldest || published_at < oldest)) oldest = published_at;
      }

      const { after } = page;
      if (!after) {
        return await finish("completed", null, {
          markMissing: skipped === 0,
          coversFrom: fetched + skipped >= META_MEDIA_LIMIT ? oldest : null,
        });
      }
      if (page.usedPercent >= MAX_USED_PERCENT || page.retryAfterMinutes > 0) {
        return await finish(
          "partial",
          `Stopped early: ${page.usedPercent}% of Meta's rate limit is used. The newest ${fetched} posts are saved.`,
          { retryAt: inMinutes(page.retryAfterMinutes || 15) },
        );
      }
      if (deps.now().getTime() - startedAt > MAX_DURATION) {
        return await finish(
          "partial",
          `Stopped early: the sync took too long. The newest ${fetched} posts are saved.`,
        );
      }
      if (cursors.has(after)) throw new MetaNoAnswerError("Meta returned the same page twice");
      cursors.add(after);
      page = await watched(deps, connection, () =>
        meta.getMediaPage(igUserId, accessToken, {
          limit: PAGE_SIZE,
          after,
          allFields: captionsAvailable,
        }),
      );
    }
  } catch (error) {
    const known = error instanceof MetaApiError || error instanceof MetaNoAnswerError;
    console.error("[sync-instagram-media]", error instanceof Error ? error.message : "unknown");
    const message = !known
      ? "The posts couldn't be saved. Check the function logs."
      : error instanceof MetaApiError
        ? describe(error)
        : `${error.message}.`;
    const limited = error instanceof MetaApiError && isRateLimit(error);
    try {
      await finish(fetched > 0 ? "partial" : "failed", message, {
        retryAt: limited ? inMinutes(error.details.retryAfterMinutes ?? 60) : null,
      });
    } catch {
      // Still "running" in the database; it counts as stopped after 5 minutes.
      console.error("[sync-instagram-media] the result couldn't be recorded");
    }
  }
}
