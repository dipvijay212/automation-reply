import { z } from "zod";

import {
  MATCH_MODES,
  REEL_VIDEO_LIMITS,
  REPLY_LIMITS,
  SCHEDULED_REEL_STATUSES,
} from "@/lib/constants/domain";
import { uniqueKeywords } from "@/lib/utils/keywords";

export const STUDIO_PAGE_SIZE = 20;

export const STUDIO_TABS = ["queue", "calendar", "cleanup", "published", "all"] as const;
export type StudioTab = (typeof STUDIO_TABS)[number];

export const CALENDAR_VIEWS = ["month", "week", "day"] as const;
export type CalendarView = (typeof CALENDAR_VIEWS)[number];

const oneOf = <const T extends readonly [string, ...string[]]>(values: T) =>
  z.string().optional().transform((v) => ((values as readonly string[]).includes(v ?? "") ? (v as T[number]) : undefined));

export const studioListParamsSchema = z.object({
  tab: oneOf(STUDIO_TABS).transform((v) => v ?? "queue"),
  view: oneOf(CALENDAR_VIEWS).transform((v) => v ?? "month"),
  date: z
    .string()
    .optional()
    .transform((v) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined)),
  q: z
    .string()
    .optional()
    .transform((v) => v?.trim().slice(0, 100) || undefined),
  status: oneOf(SCHEDULED_REEL_STATUSES),
  page: z
    .string()
    .optional()
    .transform((v) => {
      const n = Number(v);
      return Number.isInteger(n) && n > 0 ? Math.min(n, 1000) : 1;
    }),
});
export type StudioListParams = z.infer<typeof studioListParamsSchema>;

export const studioSettingsSchema = z.object({
  enabled: z.boolean(),
  dailySlots: z
    .string()
    .transform((raw) =>
      [...new Set(raw.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean))].sort(),
    )
    .refine(
      (slots) => slots.length > 0 && slots.length <= 12 && slots.every((s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s)),
      "Enter 1–12 valid 24-hour times like 10:00, 14:00, 19:00",
    ),
  maxDailyReels: z.coerce.number().int().min(1).max(25),
  retentionHours: z.coerce.number().int().min(24).max(720),
  missedWindowHours: z.coerce.number().int().min(1).max(168),
  maxRetries: z.coerce.number().int().min(1).max(10),
});
export type StudioSettingsInput = z.input<typeof studioSettingsSchema>;

export const autoScheduleSchema = z.object({
  reelIds: z.array(z.uuid()).max(100).optional(),
  startDateIst: z
    .string()
    .optional()
    .transform((v) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined)),
});

export const rescheduleReelSchema = z.object({
  id: z.uuid("Invalid reel ID"),
  scheduledForIst: z.string().min(1, "Choose a date and time (IST)"),
});

export const reelIdSchema = z.object({
  id: z.uuid("Invalid reel ID"),
});

export const startReelUploadSchema = z.object({
  title: z
    .string()
    .trim()
    .max(120, "Title must be at most 120 characters")
    .optional()
    .transform((v) => v || undefined),
  mimeType: z.enum(["video/mp4", "video/quicktime"], {
    message: "Upload an MP4 or MOV video file",
  }),
  sizeBytes: z
    .number()
    .int()
    .positive("File appears empty")
    .max(REEL_VIDEO_LIMITS.maxBytes, "Video must be 100 MB or smaller (Cloudinary Free limit)"),
  durationSec: z.number().positive().max(900).optional(),
  width: z.number().int().positive().max(10000).optional(),
  height: z.number().int().positive().max(10000).optional(),
});

/** Normalizes user-entered hashtags ("#deal, sale\n#tech" -> ["deal", "sale", "tech"]). */
export function parseHashtagsInput(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(/[\s,]+/)) {
    const cleaned = part.replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "").trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
    if (result.length >= REEL_VIDEO_LIMITS.maxHashtags) break;
  }
  return result;
}

/** Composes final Instagram caption ensuring no duplicate hashtags and <= 2,200 chars. */
export function composeReelCaption(caption: string | null, hashtags: readonly string[]): string {
  const base = (caption ?? "").trim();
  const missing = hashtags
    .map((h) => `#${h.replace(/^#+/, "")}`)
    .filter((tag) => !base.toLowerCase().includes(tag.toLowerCase()));
  return [base, missing.join(" ")].filter(Boolean).join("\n\n").slice(0, REEL_VIDEO_LIMITS.maxCaptionLength);
}

/** Parses a `datetime-local` input entered in Asia/Kolkata (+05:30) into a UTC ISO string. */
export function parseIstDateTimeToUtcIso(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  // Already carries timezone info (Z or ±HH:MM).
  if (/(?:Z|[+-]\d{2}:\d{2})$/i.test(trimmed)) {
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }
  // Treat bare YYYY-MM-DDTHH:mm as Asia/Kolkata (UTC+05:30).
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (!match) return null;
  const iso = `${match[1]}T${match[2]}:${match[3] ?? "00"}+05:30`;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/** Formats a UTC ISO timestamp as a `datetime-local` input string in Asia/Kolkata. */
export function formatUtcIsoToIstInput(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  const hour = get("hour") === "24" ? "00" : get("hour");
  return `${get("year")}-${get("month")}-${get("day")}T${hour}:${get("minute")}`;
}

export const saveScheduledReelSchema = z
  .object({
    title: z
      .string()
      .trim()
      .max(120, "Title must be at most 120 characters")
      .transform((v) => v || null),
    caption: z
      .string()
      .max(REEL_VIDEO_LIMITS.maxCaptionLength, "Caption must be at most 2,200 characters")
      .transform((v) => v.trim() || null),
    hashtags: z
      .string()
      .transform((v) => parseHashtagsInput(v)),
    shareToFeed: z.boolean(),
    thumbOffsetMs: z
      .union([z.number(), z.string()])
      .optional()
      .transform((v) => {
        if (v === undefined || v === "") return null;
        const n = Number(v);
        return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
      }),
    mode: z.enum(["draft", "scheduled"]),
    scheduledForIst: z.string().optional().default(""),
    productId: z
      .string()
      .optional()
      .transform((v) => (v && v.trim() ? v.trim() : null)),
    affiliateLinkId: z
      .string()
      .optional()
      .transform((v) => (v && v.trim() ? v.trim() : null)),
    autoEnableAutomation: z.boolean(),
    automationName: z
      .string()
      .trim()
      .max(120, "Automation name must be at most 120 characters")
      .optional()
      .transform((v) => v || null),
    keywords: z
      .string()
      .optional()
      .default("")
      .transform((v) => uniqueKeywords(v.split(/[\n,]+/))),
    matchMode: z.enum(MATCH_MODES).default("contains_word"),
    publicReplyEnabled: z.boolean().default(false),
    publicReplyTemplate: z
      .string()
      .max(REPLY_LIMITS.publicReply)
      .optional()
      .transform((v) => v?.trim() || null),
    privateReplyTemplate: z
      .string()
      .max(REPLY_LIMITS.privateReply)
      .optional()
      .transform((v) => v?.trim() || null),
  })
  .superRefine((data, ctx) => {
    const combined = composeReelCaption(data.caption, data.hashtags);
    if (combined.length > REEL_VIDEO_LIMITS.maxCaptionLength) {
      ctx.addIssue({
        code: "custom",
        path: ["caption"],
        message: `Combined caption + hashtags exceeds ${REEL_VIDEO_LIMITS.maxCaptionLength} characters`,
      });
    }
    // Meta enforces a maximum of 30 unique hashtags across the entire final caption.
    const allTags = new Set(
      [...combined.matchAll(/#([\p{L}\p{N}_]+)/gu)].map((m) => m[1]!.toLowerCase()),
    );
    if (allTags.size > REEL_VIDEO_LIMITS.maxHashtags) {
      ctx.addIssue({
        code: "custom",
        path: ["hashtags"],
        message: `Combined caption + hashtags has ${allTags.size} hashtags (Meta allows at most ${REEL_VIDEO_LIMITS.maxHashtags})`,
      });
    }
    if (data.mode === "scheduled") {
      const utc = parseIstDateTimeToUtcIso(data.scheduledForIst);
      if (!utc) {
        ctx.addIssue({
          code: "custom",
          path: ["scheduledForIst"],
          message: "Choose a valid date and time (IST)",
        });
      }
    }
    if (data.affiliateLinkId && !data.productId) {
      ctx.addIssue({
        code: "custom",
        path: ["productId"],
        message: "Select a product before choosing an affiliate link",
      });
    }
    if (data.autoEnableAutomation) {
      if (!data.productId) {
        ctx.addIssue({
          code: "custom",
          path: ["productId"],
          message: "Choose a product to auto-enable comment-to-DM automation",
        });
      }
      if (!data.affiliateLinkId) {
        ctx.addIssue({
          code: "custom",
          path: ["affiliateLinkId"],
          message: "Choose an affiliate link to auto-enable comment-to-DM automation",
        });
      }
      if (data.keywords.length === 0) {
        ctx.addIssue({
          code: "custom",
          path: ["keywords"],
          message: "Add at least one trigger keyword",
        });
      } else if (data.keywords.length > REPLY_LIMITS.keywords) {
        ctx.addIssue({
          code: "custom",
          path: ["keywords"],
          message: `At most ${REPLY_LIMITS.keywords} trigger keywords allowed`,
        });
      }
      if (!data.privateReplyTemplate) {
        ctx.addIssue({
          code: "custom",
          path: ["privateReplyTemplate"],
          message: "Write a private DM reply template with {{affiliate_url}} and {{affiliate_disclosure}}",
        });
      }
      if (data.publicReplyEnabled && !data.publicReplyTemplate) {
        ctx.addIssue({
          code: "custom",
          path: ["publicReplyTemplate"],
          message: "Write a public comment reply or disable it",
        });
      }
    }
  });
export type SaveScheduledReelInput = z.input<typeof saveScheduledReelSchema>;
