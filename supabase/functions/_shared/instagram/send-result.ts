import { REPLY_WINDOW_MS } from "../automation/decide.ts";
import { watched } from "./health.ts";
import { describe, isPermissionError, isRateLimit } from "./http.ts";
import { MetaApiError } from "./meta.ts";
import type { Connection, Deps } from "./types.ts";

export const UNCLEAR =
  "Meta gave no clear answer, so the reply may have been sent. Check the Instagram inbox. It won't be sent again by itself";

/**
 * Asks Meta for the comment. Finds made-up and deleted comments, and gives the
 * real creation time for the 7-day limit. Throws when Meta doesn't return it.
 */
export async function isRepliable(deps: Deps, connection: Connection, commentId: string) {
  const comment = await watched(deps, connection, () =>
    deps.meta.getComment(commentId, connection.accessToken),
  );
  const age = deps.now().getTime() - new Date(comment.timestamp).getTime();
  return age < REPLY_WINDOW_MS;
}

/**
 * After sending: could Meta have accepted the message anyway? Timeouts, 5xx
 * answers and the unspecific codes 1 and 2 leave that open.
 */
export function isUnclear(error: unknown): boolean {
  if (!(error instanceof MetaApiError)) return true;
  if (isRateLimit(error)) return false;
  const { httpStatus, code } = error.details;
  return httpStatus >= 500 || code === 1 || code === 2;
}

export type Refusal = {
  code: string;
  message: string;
  /** Trying again can help. */
  retry: boolean;
  /** Rate limit: minutes to send nothing at all. */
  pauseMinutes?: number;
};

/**
 * What a failed call means. Codes and subcodes are from Meta's error lists for
 * the Graph API and for Instagram messaging.
 */
export function explain(error: unknown): Refusal {
  if (!(error instanceof MetaApiError)) {
    return { code: "meta_unreachable", message: "Meta gave no usable answer.", retry: true };
  }
  const { code, subcode, httpStatus, retryAfterMinutes } = error.details;
  const message = describe(error);
  const final = (reason: string): Refusal => ({ code: reason, message, retry: false });

  if (isRateLimit(error)) {
    return { code: "rate_limited", message, retry: true, pauseMinutes: retryAfterMinutes ?? 15 };
  }
  // Temporarily blocked for policy violations: sending on would make it worse.
  if (code === 368) {
    return { code: "blocked_by_meta", message, retry: true, pauseMinutes: retryAfterMinutes ?? 60 };
  }
  if (code === 190 || code === 102) return final("token_invalid");
  if (code === 10 && [2534022, 2018278, 2018065].includes(subcode ?? 0)) {
    return final("reply_window_expired");
  }
  if (code === 10 && subcode === 2018300) return final("handled_by_other_app");
  if (isPermissionError(error)) return final("permission_denied");
  if (code === 551) return final("recipient_unavailable");
  if (code === 100) {
    if (subcode === 2534025) return final("comment_not_eligible");
    if (subcode === 33 || subcode === 2534014) return final("comment_not_found");
    if (subcode === 2534015) return final("unsupported_message");
    return final("invalid_request");
  }
  if (httpStatus >= 500 || code === 1 || code === 2) {
    return { code: "meta_server_error", message, retry: true };
  }
  return final("refused_by_meta");
}
