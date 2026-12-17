import type {
  AFFILIATE_NETWORKS,
  AUDIT_ACTOR_TYPES,
  AUTOMATION_TRIGGERS,
  EARNING_STATUSES,
  INSTAGRAM_ACCOUNT_TYPES,
  INSTAGRAM_MEDIA_TYPES,
  MATCH_MODES,
  MESSAGE_DIRECTIONS,
  MESSAGE_LOG_STATUSES,
  MESSAGE_LOG_TYPES,
  PROFILE_ROLES,
  PROMOTION_CHANNELS,
  QUEUE_MESSAGE_TYPES,
  QUEUE_STATUSES,
  RETAILERS,
  WEBHOOK_EVENT_STATUSES,
} from "@/lib/constants/domain";

import type { Tables } from "./database";

// ---------------------------------------------------------------------------
// Value unions (mirror CHECK constraints)
// ---------------------------------------------------------------------------
export type ProfileRole = (typeof PROFILE_ROLES)[number];
export type Retailer = (typeof RETAILERS)[number];
export type AffiliateNetwork = (typeof AFFILIATE_NETWORKS)[number];
export type PromotionChannel = (typeof PROMOTION_CHANNELS)[number];
export type InstagramAccountType = (typeof INSTAGRAM_ACCOUNT_TYPES)[number];
export type InstagramMediaType = (typeof INSTAGRAM_MEDIA_TYPES)[number];
export type AutomationTrigger = (typeof AUTOMATION_TRIGGERS)[number];
export type MatchMode = (typeof MATCH_MODES)[number];
export type WebhookEventStatus = (typeof WEBHOOK_EVENT_STATUSES)[number];
export type QueueMessageType = (typeof QUEUE_MESSAGE_TYPES)[number];
export type QueueStatus = (typeof QUEUE_STATUSES)[number];
export type MessageDirection = (typeof MESSAGE_DIRECTIONS)[number];
export type MessageLogType = (typeof MESSAGE_LOG_TYPES)[number];
export type MessageLogStatus = (typeof MESSAGE_LOG_STATUSES)[number];
export type EarningStatus = (typeof EARNING_STATUSES)[number];
export type AuditActorType = (typeof AUDIT_ACTOR_TYPES)[number];

// ---------------------------------------------------------------------------
// Row types (from the generated Database type)
// ---------------------------------------------------------------------------
export type Profile = Tables<"profiles">;
export type Product = Tables<"products">;
export type ProductImage = Tables<"product_images">;
export type AffiliateLink = Tables<"affiliate_links">;
export type InstagramAccount = Tables<"instagram_accounts">;
export type InstagramReel = Tables<"instagram_reels">;
export type Automation = Tables<"automations">;
export type WebhookEvent = Tables<"webhook_events">;
export type MessageQueueItem = Tables<"message_queue">;
export type MessageLog = Tables<"message_logs">;
export type AffiliateEarning = Tables<"affiliate_earnings">;
export type Setting = Tables<"settings">;
export type AuditLog = Tables<"audit_logs">;

// ---------------------------------------------------------------------------
// System health
// ---------------------------------------------------------------------------
export type HealthState = "ok" | "warning" | "error";

export type HealthCheck = {
  id: string;
  label: string;
  state: HealthState;
  detail: string;
};
