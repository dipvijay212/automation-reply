import { watched } from "./health.ts";
import { AppError, adminPost, describe, requireConnection } from "./http.ts";
import { MetaApiError } from "./meta.ts";
import { UNCLEAR, isRepliable, isUnclear } from "./send-result.ts";
import type { Deps } from "./types.ts";

/** Fixed and without links: this tests the API and must not promote anything. */
export const TEST_REPLY_TEXT =
  "Hi! This is a test reply from DealKhoj. Thanks for your comment, there's nothing you need to do.";

const UUID = /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** POST {eventId}, admin only: one private reply to one real comment event. */
export function handleTestReply(request: Request, deps: Deps): Promise<Response> {
  return adminPost(request, deps, async ({ eventId }, userId) => {
    const { store, meta } = deps;
    if (typeof eventId !== "string" || !UUID.test(eventId)) {
      throw new AppError(400, "Choose a comment");
    }
    const connection = await requireConnection(deps);
    const { accountId, igUserId, accessToken } = connection;
    const event = await store.getCommentEvent(eventId);
    if (!event?.commentId || event.field !== "comments" || !event.signatureValid) {
      throw new AppError(404, "This comment event no longer exists");
    }
    if (event.status !== "received" || event.accountId !== accountId) {
      throw new AppError(
        409,
        event.lastError ??
          (event.status === "queued"
            ? "An automation will answer this comment, and Meta allows one private reply per comment"
            : "This comment can't get a test reply"),
      );
    }

    // Ask Meta about the comment first, so a made-up event never gets a reply.
    const { commentId } = event;
    if (!(await isRepliable(deps, connection, commentId))) {
      throw new AppError(409, "Private replies are only allowed within 7 days of the comment");
    }

    const replyId = await store.claimReply(eventId, userId, TEST_REPLY_TEXT);
    if (!replyId) throw new AppError(409, "This comment already has a private reply");

    let sent: { messageId: string; recipientId: string };
    try {
      const { messageId, recipientId } = await watched(deps, connection, () =>
        meta.sendPrivateReply(igUserId, commentId, TEST_REPLY_TEXT, accessToken),
      );
      sent = { messageId, recipientId };
    } catch (error) {
      // Only a clear refusal proves that nothing was sent.
      if (!isUnclear(error)) {
        await store.finishReply(replyId, {
          status: "failed",
          error: error instanceof MetaApiError ? describe(error) : "Not sent",
        });
        throw error;
      }
      await store.finishReply(replyId, { status: "unknown", error: UNCLEAR });
      throw new AppError(502, UNCLEAR);
    }

    try {
      await store.finishReply(replyId, { status: "sent", ...sent });
      await store.recordPermissionError(connection.connectionId, null);
    } catch {
      throw new AppError(
        500,
        `The reply was sent (message ${sent.messageId}) but couldn't be recorded. It won't be sent again`,
      );
    }
    return sent;
  });
}
