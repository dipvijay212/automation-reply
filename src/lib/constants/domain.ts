/**
 * Allowed values for text columns guarded by CHECK constraints.
 * MUST stay in sync with supabase/migrations (constraint names in comments).
 * The generated Database types see these columns as `string`; these unions
 * restore precision in app code and Zod schemas.
 */

// profiles_role_valid
export const PROFILE_ROLES = ["admin", "viewer"] as const;

// Retailers offered for new links (the DB accepts any lowercase slug).
export const RETAILERS = ["amazon", "flipkart"] as const;

export { RETAILER_LABELS } from "../../../supabase/functions/_shared/automation/values.ts";

// Networks offered for new links (the DB accepts any lowercase slug).
export const AFFILIATE_NETWORKS = [
  "earnkaro",
  "amazon_associates",
  "flipkart_affiliate",
  "other",
] as const;

/** Includes networks that older links may still use. */
export const AFFILIATE_NETWORK_LABELS = {
  earnkaro: "EarnKaro",
  amazon_associates: "Amazon Associates",
  flipkart_affiliate: "Flipkart Affiliate",
  other: "Other",
  cuelinks: "Cuelinks",
  admitad: "Admitad",
  direct: "Direct program",
} as const;

// affiliate_links_allowed_channels_valid
export const PROMOTION_CHANNELS = [
  "instagram_bio",
  "instagram_story",
  "instagram_dm",
  "whatsapp",
  "telegram",
  "public_page",
] as const;

export const PROMOTION_CHANNEL_LABELS: Record<(typeof PROMOTION_CHANNELS)[number], string> = {
  instagram_bio: "Instagram bio",
  instagram_story: "Instagram story",
  instagram_dm: "Instagram DM",
  whatsapp: "WhatsApp",
  telegram: "Telegram",
  public_page: "Public product page",
};

// affiliate_links_verification_status_valid
export const LINK_VERIFICATION_STATUSES = ["unverified", "verified", "broken"] as const;

export const LINK_VERIFICATION_LABELS: Record<(typeof LINK_VERIFICATION_STATUSES)[number], string> =
  {
    unverified: "Not verified",
    verified: "Verified",
    broken: "Not working",
  };

/** Label for a stored slug; unknown slugs are shown as they are. */
export function labelFor(labels: Record<string, string>, value: string): string {
  return labels[value] ?? value;
}

/** Needed by the Instagram workflow (Meta Unified Login). Same list as _shared/instagram/meta.ts. */
export const INSTAGRAM_PERMISSIONS = [
  "instagram_basic",
  "instagram_manage_comments",
  "instagram_manage_messages",
] as const;

/** Extra permission required by Content Studio to publish Reels via Unified Login. */
export const CONTENT_PUBLISH_PERMISSION = "instagram_content_publish" as const;

/** scheduled_reels.status (scheduled_reels_status_valid). */
export const SCHEDULED_REEL_STATUSES = [
  "uploading",
  "draft",
  "scheduled",
  "creating_container",
  "processing",
  "publishing",
  "published",
  "failed",
  "unknown",
  "cancelled",
] as const;

export type ScheduledReelStatus = (typeof SCHEDULED_REEL_STATUSES)[number];

export const SCHEDULED_REEL_STATUS_LABELS: Record<ScheduledReelStatus, string> = {
  uploading: "Uploading",
  draft: "Draft",
  scheduled: "Scheduled",
  creating_container: "Creating container",
  processing: "Processing",
  publishing: "Publishing",
  published: "Published",
  failed: "Failed",
  unknown: "Checking status",
  cancelled: "Cancelled",
};

/** Reel video constraints enforced in browser and server (Cloudinary Free + Meta Reels). */
export const REEL_VIDEO_LIMITS = {
  maxBytes: 100 * 1024 * 1024,
  recommendedBytes: 50 * 1024 * 1024,
  minDurationSec: 3,
  maxDurationSec: 90,
  maxCaptionLength: 2200,
  maxHashtags: 30,
  allowedFormats: ["mp4", "mov"] as const,
} as const;

// instagram_accounts_account_type_valid
export const INSTAGRAM_ACCOUNT_TYPES = ["BUSINESS", "MEDIA_CREATOR"] as const;

// instagram_reels_media_type_valid
export const INSTAGRAM_MEDIA_TYPES = ["VIDEO", "IMAGE", "CAROUSEL_ALBUM"] as const;

// automations_trigger_type_valid
export const AUTOMATION_TRIGGERS = ["comment", "dm"] as const;

export const AUTOMATION_TRIGGER_LABELS: Record<(typeof AUTOMATION_TRIGGERS)[number], string> = {
  comment: "Comment keyword",
  dm: "DM keyword",
};

// automations_match_mode_valid
export const MATCH_MODES = ["exact", "contains", "contains_word"] as const;

export const MATCH_MODE_LABELS: Record<(typeof MATCH_MODES)[number], string> = {
  contains_word: "Whole word",
  exact: "Exact match",
  contains: "Contains",
};

/** Instagram limits mirrored by automations_*_reply_length constraints. */
export const REPLY_LIMITS = {
  publicReply: 2200,
  privateReply: 1000,
  keywords: 25,
  keywordLength: 50,
} as const;

// webhook_events_status_valid
export const WEBHOOK_EVENT_STATUSES = [
  "received",
  "queued",
  "processed",
  "ignored",
  "failed",
] as const;

// message_queue_message_type_valid
export const QUEUE_MESSAGE_TYPES = ["comment_reply", "private_reply"] as const;

// message_queue_status_valid
// uncertain = it may have been sent: never resent by itself, waits for review.
export const QUEUE_STATUSES = [
  "pending",
  "processing",
  "accepted",
  "failed",
  "expired",
  "cancelled",
  "uncertain",
] as const;

/** Failure reasons that are permanent and never eligible for manual retry. */
export const NON_RETRYABLE_FAILURE_REASONS = [
  "reply_window_expired",
  "comment_not_found",
  "comment_not_eligible",
  "recipient_unavailable",
  "handled_by_other_app",
  "unsupported_message",
  "invalid_request",
  "no_clear_answer",
  "not_sent",
] as const;

// message_logs_direction_valid / message_type_valid / status_valid
export const MESSAGE_DIRECTIONS = ["inbound", "outbound"] as const;
export const MESSAGE_LOG_TYPES = [
  "comment",
  "comment_reply",
  "private_reply",
  "direct_message",
] as const;
export const MESSAGE_LOG_STATUSES = ["received", "sent", "failed", "skipped"] as const;

// affiliate_earnings_status_valid, in the order a commission usually goes through.
export const EARNING_STATUSES = ["estimated", "pending", "confirmed", "paid"] as const;

export const EARNING_STATUS_LABELS: Record<(typeof EARNING_STATUSES)[number], string> = {
  estimated: "Estimated",
  pending: "Pending",
  confirmed: "Confirmed",
  paid: "Paid",
};

// audit_logs_actor_type_valid
export const AUDIT_ACTOR_TYPES = ["admin", "system"] as const;

/** Keys seeded by the analytics_settings_audit and later migrations. */
export const SETTING_KEYS = {
  brandName: "brand.name",
  brandLogoUrl: "brand.logo_url",
  brandTagline: "brand.tagline",
  defaultCurrency: "catalog.default_currency",
  priceVerificationIntervalDays: "catalog.price_verification_interval_days",
  defaultKeywords: "automations.default_keywords",
  defaultPrivateReplyTemplate: "automations.default_private_reply_template",
  defaultAffiliateDisclosure: "automations.default_affiliate_disclosure",
  whatsappChannelUrl: "whatsapp.channel_url",
  publicPageEnabled: "public_page.enabled",
  publicPageContactEmail: "public_page.contact_email",
  automationsEnabled: "automations.enabled",
  messagesMaxAttempts: "messages.max_attempts",
  privateRepliesPerHour: "messages.private_replies_per_hour",
  usagePausePercent: "messages.usage_pause_percent",
  edgeCallsPerMonth: "platform.edge_invocations_per_month",
  storageLimitMb: "platform.storage_mb",
  webhooksRetentionDays: "webhooks.retention_days",
  messagesRetentionDays: "messages.retention_days",
  auditRetentionDays: "audit.retention_days",
  clicksEnabled: "analytics.clicks_enabled",
  studioEnabled: "studio.enabled",
  studioDailySlots: "studio.daily_slots",
  studioMaxDailyReels: "studio.max_daily_reels",
  studioRetentionHours: "studio.retention_hours",
  studioMissedWindowHours: "studio.missed_window_hours",
  studioMaxRetries: "studio.max_retries",
} as const;

/** Supported product/default currencies (ISO 4217). */
export const SUPPORTED_CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "SGD"] as const;

/** product_images.status (product_images_status_valid). */
export const PRODUCT_IMAGE_STATUSES = ["pending", "ready"] as const;

/** Supabase Storage bucket for product images (private; see the product_images migration). */
export const PRODUCT_IMAGES_BUCKET = "product-images";
