import { MAX_DM_BYTES, byteLength } from "../automation/template.ts";
import { retryTime } from "./backoff.ts";
import { watched } from "./health.ts";
import { AppError, requireConnection } from "./http.ts";
import { logStep } from "./log.ts";
import { MetaApiError, MetaNoAnswerError } from "./meta.ts";
import { UNCLEAR, explain, isRepliable, isUnclear } from "./send-result.ts";
import type { Connection, Deps, QueuedMessage, SendResult } from "./types.ts";

const MINUTE = 60 * 1000;

const isMetaError = (error: unknown) =>
  error instanceof MetaApiError || error instanceof MetaNoAnswerError;

/** Codes and Meta's trace ID for support. The message itself goes to last_error. */
function responseOf(error: unknown): Record<string, unknown> {
  if (!(error instanceof MetaApiError)) return { http_status: null };
  const { httpStatus, type, code, subcode, traceId, retryAfterMinutes } = error.details;
  return {
    http_status: httpStatus,
    type,
    code,
    subcode,
    trace_id: traceId,
    retry_after_minutes: retryAfterMinutes,
  };
}

/** Sends the messages that are due, one after the other. */
export async function sendMessages(deps: Deps, until: number): Promise<number> {
  let count = 0;
  while (deps.now().getTime() < until) {
    const message = await deps.store.claimMessage();
    if (!message) break;
    await sendMessage(deps, message);
    count += 1;
  }
  return count;
}

async function sendMessage(deps: Deps, message: QueuedMessage): Promise<void> {
  const ids = {
    message_id: message.id,
    event_id: message.eventId,
    comment_id: message.commentId,
    type: message.type,
    attempt: message.attempt,
  };
  const startedAt = deps.now().getTime();
  const result = await attempt(deps, message);
  if (!result) {
    logStep("message_not_sent", { ...ids, reason: "no_longer_allowed" });
    return;
  }
  result.details.duration_ms = deps.now().getTime() - startedAt;

  // If this fails after Meta accepted the message, the lease runs out and the
  // database closes the job as "uncertain". It's never sent twice by itself.
  let status: string | null;
  try {
    status = await deps.store.finishMessage(message, result);
  } catch (error) {
    logStep(
      "message_not_recorded",
      {
        ...ids,
        result: result.status,
        meta_message_id: result.status === "accepted" ? result.messageId : null,
      },
      "error",
    );
    throw error;
  }
  const failed = result.status !== "accepted";
  logStep(
    failed ? "message_failed" : "message_accepted",
    { ...ids, reason: failed ? result.code : undefined, status: status ?? "lease_lost" },
    failed ? "error" : "info",
  );
}

/** One attempt, or null when the message may no longer be sent. */
async function attempt(deps: Deps, message: QueuedMessage): Promise<SendResult | null> {
  const isPrivate = message.type === "private_reply";
  const details: Record<string, unknown> = {
    request: {
      method: "POST",
      endpoint: isPrivate ? "/<account>/messages" : "/<comment>/replies",
      comment_id: message.commentId,
      text_bytes: byteLength(message.text),
      attempt: message.attempt,
    },
  };
  const failed = (code: string, error: string) => ({
    status: "failed" as const,
    code,
    error,
    retryAt: null,
    pauseUntil: null,
    details,
  });
  const refused = (error: unknown, step: string): SendResult => {
    const { code, message: text, retry, pauseMinutes } = explain(error);
    details.response = { step, ...responseOf(error) };
    const at = (minutes: number) => new Date(deps.now().getTime() + minutes * MINUTE).toISOString();
    return {
      status: "failed",
      code,
      error: text,
      // The database stops at max_attempts and at the deadline.
      retryAt: retry ? retryTime(deps.now(), message.attempt, pauseMinutes) : null,
      pauseUntil: pauseMinutes ? at(pauseMinutes) : null,
      details,
    };
  };

  if (!isPrivate && message.type !== "comment_reply") {
    return failed("unsupported_message", "This kind of message can't be sent.");
  }
  if (isPrivate && byteLength(message.text) > MAX_DM_BYTES) {
    return failed("unsupported_message", `The message is longer than ${MAX_DM_BYTES} bytes.`);
  }

  let connection: Connection;
  try {
    connection = await requireConnection(deps);
  } catch (error) {
    if (error instanceof AppError) return failed("invalid_connection", `${error.message}.`);
    throw error;
  }
  if (connection.accountId !== message.accountId) {
    return failed("invalid_connection", "The comment belongs to another Instagram account.");
  }

  // Reading the comment first is safe to repeat, so problems with the network
  // or Meta mostly show up here, where a retry can't send anything twice.
  if (isPrivate) {
    try {
      if (!(await isRepliable(deps, connection, message.commentId))) {
        return {
          ...failed("reply_window_expired", "The comment is more than 7 days old."),
          status: "expired",
        };
      }
    } catch (error) {
      if (!isMetaError(error)) throw error;
      return refused(error, "read_comment");
    }
  }

  if (!(await deps.store.beginSend(message))) return null;
  try {
    const { accessToken, igUserId } = connection;
    const sent = await watched(deps, connection, async () =>
      isPrivate
        ? await deps.meta.sendPrivateReply(igUserId, message.commentId, message.text, accessToken)
        : {
            recipientId: null,
            ...(await deps.meta.replyToComment(message.commentId, message.text, accessToken)),
          },
    );
    const { usedPercent, retryAfterMinutes } = sent.usage;
    details.response = { step: "send", http_status: 200, used_percent: usedPercent };
    return {
      status: "accepted",
      messageId: sent.messageId,
      recipientId: sent.recipientId,
      // The database also pauses when used_percent gets close to the limit.
      pauseUntil: retryAfterMinutes
        ? new Date(deps.now().getTime() + retryAfterMinutes * MINUTE).toISOString()
        : null,
      details,
    };
  } catch (error) {
    if (!isUnclear(error)) return refused(error, "send");
    details.response = { step: "send", ...responseOf(error) };
    return {
      status: "uncertain",
      code: "no_clear_answer",
      error: `${UNCLEAR}.`,
      pauseUntil: null,
      details,
    };
  }
}
