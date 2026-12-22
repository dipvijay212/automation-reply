import { failure, reply, requireConnection, requireCron } from "./http.ts";
import { logStep } from "./log.ts";
import type { Deps } from "./types.ts";
import { type ParsedEvent, polledComment, toStored } from "./webhook.ts";
import { runWorker } from "./worker.ts";

/** Shown as the source of the event, where webhooks show the secret that signed it. */
export const POLL_SOURCE = "comment_polling";
/** Meta accepts a private reply for 7 days; older comments can't be answered. */
const WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/** Newest first, so this covers every comment between two runs on a small account. */
const COMMENTS_PER_POST = 50;

/**
 * POST with x-cron-secret, from private.run_comment_poll(), which Cron runs
 * every 2 minutes. Reads recent comments on the posts that matter and stores
 * the new ones exactly as the webhook would, then answers them.
 *
 * Without Advanced Access Meta delivers no comment webhooks, so this is how
 * comments arrive. With it, both paths may see a comment; it's stored and
 * answered once, because both use the same dedupe key.
 */
export async function handlePollComments(request: Request, deps: Deps): Promise<Response> {
  try {
    requireCron(request, deps);
    return reply({ ok: true, data: await pollComments(deps) });
  } catch (error) {
    return failure(error);
  }
}

export async function pollComments(deps: Deps) {
  const done = { posts: 0, comments: 0, stored: 0, replies: 0 };
  const account = await deps.store.getWebhookAccount();
  if (!account) return done;
  const { accessToken } = await requireConnection(deps);

  const since = deps.now().getTime() - WINDOW_MS;
  const found: ParsedEvent[] = [];
  for (const mediaId of await deps.store.listPollMedia(account.accountId)) {
    const comments = await deps.meta.getMediaComments(mediaId, accessToken, COMMENTS_PER_POST);
    done.posts += 1;
    for (const comment of comments) {
      const event = polledComment(account.igUserId, mediaId, comment);
      if (!event?.occurredAt || Date.parse(event.occurredAt) < since) continue;
      found.push(event);
    }
  }
  done.comments = found.length;

  const known = new Set(await deps.store.knownEventKeys(found.map((event) => event.identity)));
  const fresh = found.filter((event) => !known.has(event.identity));
  if (fresh.length === 0) return done;

  const events = await Promise.all(fresh.map((event) => toStored(event, account, POLL_SOURCE)));
  await deps.store.acceptEvents(events);
  done.stored = events.length;
  logStep("comments_polled", { posts: done.posts, stored: done.stored });

  // Called by Cron, so there's time to answer them now instead of a minute later.
  if (events.some((event) => !event.ignored)) {
    done.replies = (await runWorker(deps)).messages;
  }
  return done;
}
