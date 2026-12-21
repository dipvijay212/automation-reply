import { matchesKeywords, type KeywordMatchMode } from "./keywords.ts";
import { MAX_DM_BYTES, byteLength, renderTemplate, usedVariables } from "./template.ts";
import { templateValues } from "./values.ts";

/** Meta allows a private reply for 7 days after the comment. */
export const REPLY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** A comment event waiting to be handled. */
export type QueuedComment = {
  eventId: string;
  /** Identifies this claim of the event. */
  attempt: number;
  accountId: string | null;
  igEntryId: string | null;
  commentId: string | null;
  text: string | null;
  fromId: string | null;
  fromUsername: string | null;
  /** The post, and the original one when the comment is on an ad. */
  mediaIds: string[];
  commentedAt: string;
};

export type ContextProduct = {
  name: string;
  product_code: string;
  display_price: number | null;
  currency: string;
  is_active: boolean;
  archived_at: string | null;
};
export type ContextLink = {
  retailer: string;
  affiliate_url: string;
  is_active: boolean;
  verification_status: string;
  allowed_channels: string[];
};
export type ContextAutomation = {
  id: string;
  /** Null when it applies to every post. */
  reel_id: string | null;
  is_enabled: boolean;
  trigger_keywords: string[];
  match_mode: string;
  public_reply_template: string | null;
  private_reply_template: string | null;
  product: ContextProduct | null;
  link: ContextLink | null;
};
/** What load_comment_context() returns. */
export type CommentContext = {
  account: {
    ig_user_id: string;
    username: string;
    is_active: boolean;
    health: string;
    token_expires_at: string | null;
  } | null;
  reel: { id: string } | null;
  /** For this post or for all posts, unarchived. Most specific, then oldest, first. */
  automations: ContextAutomation[];
  already_replied: boolean;
};

/** Why a comment gets no reply. The codes are stored in webhook_events.reason_code. */
export const IGNORE_REASONS = {
  invalid_connection: "The Instagram connection isn't usable. Check it or connect again",
  wrong_account: "Not for the connected account",
  invalid_event: "The event has no comment or post ID",
  own_comment: "Sent by the connected account itself",
  unknown_reel: "This post isn't saved here. Sync the reels",
  no_automation: "No automation for this post",
  automation_inactive: "The automation for this post is paused",
  no_keyword_match: "No trigger keyword in the comment",
  already_replied: "This comment already has a private reply",
  reply_window_expired: "Older than 7 days, so Meta no longer allows a private reply",
  product_missing: "The automation has no product",
  product_inactive: "The product is inactive or archived",
  link_missing: "The automation has no affiliate link",
  link_inactive: "The affiliate link is inactive or marked as not working",
  dm_not_approved: "The affiliate link isn't approved for Instagram DM",
  template_invalid: "The private reply can't be filled in or is too long",
} as const;
export type IgnoreCode = keyof typeof IGNORE_REASONS;

export type Decision =
  | {
      action: "reply";
      automationId: string;
      privateText: string;
      /** Posted only after Meta accepted the private reply. */
      publicText: string | null;
      deadline: string;
    }
  | { action: "ignore"; code: IgnoreCode; automationId: string | null };

/**
 * Decides what one comment gets. Pure: the facts come from the database, and
 * queueing and sending check the ones that can change in between again.
 */
export function decideComment(
  comment: QueuedComment,
  context: CommentContext,
  now: Date,
): Decision {
  const ignore = (code: IgnoreCode, automationId: string | null = null): Decision => ({
    action: "ignore",
    code,
    automationId,
  });

  const { account } = context;
  if (
    !account?.is_active ||
    account.health === "token_invalid" ||
    (account.token_expires_at !== null && new Date(account.token_expires_at) <= now)
  ) {
    return ignore("invalid_connection");
  }
  if (comment.igEntryId !== account.ig_user_id) return ignore("wrong_account");
  if (!comment.commentId || comment.mediaIds.length === 0) return ignore("invalid_event");
  if (
    comment.fromId === account.ig_user_id ||
    comment.fromUsername?.toLowerCase() === account.username.toLowerCase()
  ) {
    return ignore("own_comment");
  }

  const { automations } = context;
  if (automations.length === 0) return ignore(context.reel ? "no_automation" : "unknown_reel");
  const active = automations.filter((a) => a.is_enabled);
  if (active.length === 0) return ignore("automation_inactive");

  // Meta allows one private reply per comment, so the first match wins.
  const match = active.find((a) =>
    matchesKeywords(comment.text ?? "", a.trigger_keywords, a.match_mode as KeywordMatchMode),
  );
  if (!match) return ignore("no_keyword_match");
  const stop = (code: IgnoreCode) => ignore(code, match.id);

  if (context.already_replied) return stop("already_replied");
  const deadline = new Date(new Date(comment.commentedAt).getTime() + REPLY_WINDOW_MS);
  if (!(deadline > now)) return stop("reply_window_expired");

  const { product, link } = match;
  if (!product) return stop("product_missing");
  if (!product.is_active || product.archived_at) return stop("product_inactive");
  if (!link) return stop("link_missing");
  if (!link.is_active || link.verification_status === "broken") return stop("link_inactive");
  if (!link.allowed_channels.includes("instagram_dm")) return stop("dm_not_approved");

  const values = templateValues(product, link);
  const fill = (template: string | null): string | null => {
    if (!template?.trim()) return null;
    // A leftover {{price}} must never reach anyone.
    const filled = [...usedVariables(template)].every(
      (name) => Object.hasOwn(values, name) && values[name as keyof typeof values] !== undefined,
    );
    return filled ? renderTemplate(template, values) : null;
  };
  const privateText = fill(match.private_reply_template);
  if (!privateText || byteLength(privateText) > MAX_DM_BYTES) return stop("template_invalid");
  return {
    action: "reply",
    automationId: match.id,
    privateText,
    // The public reply is optional: without it the private one still goes out.
    publicText: fill(match.public_reply_template),
    deadline: deadline.toISOString(),
  };
}
