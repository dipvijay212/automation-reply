import { z } from "zod";

import { templateProblem } from "@/lib/automations/template";
import { REPLY_LIMITS, SUPPORTED_CURRENCIES } from "@/lib/constants/domain";
import { uniqueKeywords } from "@/lib/utils/keywords";

const optionalHttpsOrPath = (label: string) =>
  z
    .string()
    .trim()
    .max(500, `${label} is too long`)
    .refine(
      (v) => v === "" || v.startsWith("https://") || v.startsWith("/"),
      `${label} must start with https:// or /`,
    );

const optionalHttpsUrl = (label: string) =>
  z
    .string()
    .trim()
    .max(500, `${label} is too long`)
    .refine((v) => {
      if (v === "") return true;
      try {
        const u = new URL(v);
        return u.protocol === "https:";
      } catch {
        return false;
      }
    }, `${label} must be a valid https:// URL`);

export const brandSettingsSchema = z.object({
  brandName: z
    .string()
    .trim()
    .min(1, "Enter a brand name")
    .max(80, "Keep the brand name under 80 characters"),
  brandLogoUrl: optionalHttpsOrPath("Logo URL"),
  tagline: z.string().trim().max(200, "Keep the tagline under 200 characters"),
});
export type BrandSettingsInput = z.input<typeof brandSettingsSchema>;

export const catalogSettingsSchema = z.object({
  defaultCurrency: z.enum(SUPPORTED_CURRENCIES, "Choose a supported currency"),
  priceVerificationIntervalDays: z.coerce
    .number({ error: "Enter a number of days" })
    .int("Enter a whole number")
    .min(1, "At least 1 day")
    .max(365, "At most 365 days"),
});
export type CatalogSettingsInput = z.input<typeof catalogSettingsSchema>;

export const automationDefaultsSchema = z.object({
  defaultKeywords: z
    .string()
    .max(2000)
    .transform((value) => uniqueKeywords(value.split(/[,\n]/)))
    .pipe(
      z
        .array(
          z
            .string()
            .max(
              REPLY_LIMITS.keywordLength,
              `Keywords can have at most ${REPLY_LIMITS.keywordLength} characters`,
            ),
        )
        .min(1, "Add at least one default keyword")
        .max(REPLY_LIMITS.keywords, `Use at most ${REPLY_LIMITS.keywords} keywords`),
    ),
  defaultPrivateReplyTemplate: z
    .string()
    .trim()
    .min(1, "Write a default reply template")
    .max(REPLY_LIMITS.privateReply, `Keep under ${REPLY_LIMITS.privateReply} characters`)
    .superRefine((value, ctx) => {
      const problem = templateProblem(value);
      if (problem) ctx.addIssue({ code: "custom", message: problem });
    }),
  defaultAffiliateDisclosure: z
    .string()
    .trim()
    .min(1, "Enter a default affiliate disclosure")
    .max(250, "Keep under 250 characters"),
});
export type AutomationDefaultsInput = z.input<typeof automationDefaultsSchema>;

export const whatsappSettingsSchema = z.object({
  whatsappChannelUrl: optionalHttpsUrl("WhatsApp channel URL"),
});
export type WhatsappSettingsInput = z.input<typeof whatsappSettingsSchema>;

export const retentionSettingsSchema = z.object({
  webhooksRetentionDays: z.coerce
    .number({ error: "Enter a number of days" })
    .int("Enter a whole number")
    .min(2, "Webhooks must be kept for at least 2 days")
    .max(3650, "At most 3650 days"),
  messagesRetentionDays: z.coerce
    .number({ error: "Enter a number of days" })
    .int("Enter a whole number")
    .min(14, "Messages must be kept for at least 14 days (longer than Meta's 7-day window)")
    .max(3650, "At most 3650 days"),
  auditRetentionDays: z.coerce
    .number({ error: "Enter a number of days" })
    .int("Enter a whole number")
    .min(30, "Audit logs must be kept for at least 30 days")
    .max(3650, "At most 3650 days"),
});
export type RetentionSettingsInput = z.input<typeof retentionSettingsSchema>;

