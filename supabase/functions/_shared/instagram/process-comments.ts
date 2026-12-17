import { IGNORE_REASONS, decideComment, type QueuedComment } from "../automation/decide.ts";
import { retryTime } from "./backoff.ts";
import { logStep } from "./log.ts";
import type { Deps } from "./types.ts";

/**
 * Takes queued comments and gives each one an outcome: a private reply in
 * message_queue, or a recorded reason. Never calls Meta. Safe to run in
 * parallel: every comment is claimed by one worker.
 */
export async function processComments(deps: Deps, until: number): Promise<number> {
  let handled = 0;
  while (deps.now().getTime() < until) {
    const comments = await deps.store.claimComments();
    if (comments.length === 0) break;
    for (const comment of comments) await processComment(deps, comment);
    handled += comments.length;
  }
  return handled;
}

async function processComment(deps: Deps, comment: QueuedComment): Promise<void> {
  const { store } = deps;
  const ids = {
    event_id: comment.eventId,
    comment_id: comment.commentId,
    media_id: comment.mediaIds[0],
    attempt: comment.attempt,
  };
  try {
    const context = await store.loadCommentContext(comment);
    const decision = decideComment(comment, context, deps.now());
    const automation_id = decision.automationId;

    if (decision.action === "ignore") {
      const { code } = decision;
      const saved = await store.ignoreComment(comment, code, `${IGNORE_REASONS[code]}.`);
      logStep(saved ? "comment_ignored" : "comment_lost", { ...ids, automation_id, reason: code });
      return;
    }
    const result = await store.queuePrivateReply(comment, decision);
    logStep(
      { queued: "reply_queued", duplicate: "comment_ignored", lost: "comment_lost" }[result],
      { ...ids, automation_id, reason: result === "duplicate" ? "already_replied" : undefined },
    );
  } catch (error) {
    // After 5 attempts the database marks it as failed.
    const message = error instanceof Error ? error.message : "unknown";
    logStep("comment_error", { ...ids, error: message }, "error");
    const retryAt = retryTime(deps.now(), comment.attempt);
    try {
      await store.retryComment(comment, message, retryAt);
    } catch {
      // Still locked: another worker takes it over after 5 minutes.
      logStep("comment_unlock_failed", ids, "error");
    }
  }
}
