import "server-only";

import { z } from "zod";

import {
  AFFILIATE_DISCLOSURE,
  DEFAULT_PRIVATE_REPLY,
} from "@/lib/automations/template";
import { SETTING_KEYS, SUPPORTED_CURRENCIES } from "@/lib/constants/domain";
import { siteConfig } from "@/lib/constants/site";
import { PRICE_STALE_AFTER_DAYS } from "@/lib/products/price-verification";
import { createClient } from "@/lib/supabase/server";
import {
  automationDefaultsSchema,
  brandSettingsSchema,
  catalogSettingsSchema,
  retentionSettingsSchema,
  whatsappSettingsSchema,
} from "@/lib/validations/settings";
import type { ActionResult } from "@/types/action";
import type { Json } from "@/types/database";

export type AdminSettings = {
  brandName: string;
  brandLogoUrl: string;
  tagline: string;
  defaultCurrency: (typeof SUPPORTED_CURRENCIES)[number];
  priceVerificationIntervalDays: number;
  defaultKeywords: string[];
  defaultPrivateReplyTemplate: string;
  defaultAffiliateDisclosure: string;
  whatsappChannelUrl: string;
  automationsEnabled: boolean;
  webhooksRetentionDays: number;
  messagesRetentionDays: number;
  auditRetentionDays: number;
};

export type RetentionPreview = {
  webhooksRetentionDays: number;
  messagesRetentionDays: number;
  auditRetentionDays: number;
  expiredWebhookEvents: number;
  expiredMessageLogs: number;
  expiredMessageJobs: number;
  expiredAuditLogs: number;
};

export type PurgeResult = {
  webhookEventsDeleted: number;
  messageLogsDeleted: number;
  messageJobsDeleted: number;
  auditLogsDeleted: number;
};

const fail = (error: string, fieldErrors?: Record<string, string[]>): ActionResult<never> => ({
  ok: false,
  error,
  fieldErrors,
});

const str = (val: Json | undefined, fallback: string) =>
  typeof val === "string" ? val : fallback;

const int = (val: Json | undefined, fallback: number, min: number, max: number) => {
  const n = typeof val === "number" ? val : typeof val === "string" ? Number(val) : NaN;
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

const strArray = (val: Json | undefined, fallback: string[]) =>
  Array.isArray(val) && val.every((x) => typeof x === "string") && val.length > 0
    ? (val as string[])
    : fallback;

export async function getAdminSettings(): Promise<AdminSettings> {
  const supabase = await createClient();
  const keys = [
    SETTING_KEYS.brandName,
    SETTING_KEYS.brandLogoUrl,
    SETTING_KEYS.brandTagline,
    SETTING_KEYS.defaultCurrency,
    SETTING_KEYS.priceVerificationIntervalDays,
    SETTING_KEYS.defaultKeywords,
    SETTING_KEYS.defaultPrivateReplyTemplate,
    SETTING_KEYS.defaultAffiliateDisclosure,
    SETTING_KEYS.whatsappChannelUrl,
    SETTING_KEYS.automationsEnabled,
    SETTING_KEYS.webhooksRetentionDays,
    SETTING_KEYS.messagesRetentionDays,
    SETTING_KEYS.auditRetentionDays,
  ];
  const { data, error } = await supabase.from("settings").select("key, value").in("key", keys);
  if (error) throw new Error("Could not load settings.", { cause: error });

  const map = new Map(data.map((row) => [row.key, row.value]));
  const rawCurrency = str(map.get(SETTING_KEYS.defaultCurrency), "INR");
  const defaultCurrency = (SUPPORTED_CURRENCIES as readonly string[]).includes(rawCurrency)
    ? (rawCurrency as AdminSettings["defaultCurrency"])
    : "INR";

  return {
    brandName: str(map.get(SETTING_KEYS.brandName), siteConfig.name) || siteConfig.name,
    brandLogoUrl: str(map.get(SETTING_KEYS.brandLogoUrl), ""),
    tagline: str(map.get(SETTING_KEYS.brandTagline), siteConfig.tagline),
    defaultCurrency,
    priceVerificationIntervalDays: int(
      map.get(SETTING_KEYS.priceVerificationIntervalDays),
      PRICE_STALE_AFTER_DAYS,
      1,
      365,
    ),
    defaultKeywords: strArray(map.get(SETTING_KEYS.defaultKeywords), ["LINK"]),
    defaultPrivateReplyTemplate: str(
      map.get(SETTING_KEYS.defaultPrivateReplyTemplate),
      DEFAULT_PRIVATE_REPLY,
    ),
    defaultAffiliateDisclosure: str(
      map.get(SETTING_KEYS.defaultAffiliateDisclosure),
      AFFILIATE_DISCLOSURE,
    ),
    whatsappChannelUrl: str(map.get(SETTING_KEYS.whatsappChannelUrl), ""),
    automationsEnabled: map.get(SETTING_KEYS.automationsEnabled) === true,
    webhooksRetentionDays: int(map.get(SETTING_KEYS.webhooksRetentionDays), 30, 2, 3650),
    messagesRetentionDays: int(map.get(SETTING_KEYS.messagesRetentionDays), 90, 14, 3650),
    auditRetentionDays: int(map.get(SETTING_KEYS.auditRetentionDays), 365, 30, 3650),
  };
}

async function upsertSettings(
  entries: { key: string; value: NonNullable<Json>; description: string }[],
) {
  const supabase = await createClient();
  const { error } = await supabase.from("settings").upsert(entries, { onConflict: "key" });
  if (error) {
    console.error("[settings] save", error.message);
    return fail("Could not save settings. Check the values and try again.");
  }
  return null;
}

export async function saveBrandSettings(input: unknown): Promise<ActionResult> {
  const parsed = brandSettingsSchema.safeParse(input);
  if (!parsed.success) {
    return fail("Check the marked fields.", z.flattenError(parsed.error).fieldErrors);
  }
  const { brandName, brandLogoUrl, tagline } = parsed.data;
  return (
    (await upsertSettings([
      { key: SETTING_KEYS.brandName, value: brandName, description: "Public and admin brand name." },
      {
        key: SETTING_KEYS.brandLogoUrl,
        value: brandLogoUrl,
        description: "Optional HTTPS or relative URL for the brand logo.",
      },
      {
        key: SETTING_KEYS.brandTagline,
        value: tagline,
        description: "Short brand tagline shown on public pages.",
      },
    ])) ?? { ok: true, data: undefined, message: "Brand settings saved." }
  );
}

export async function saveCatalogSettings(input: unknown): Promise<ActionResult> {
  const parsed = catalogSettingsSchema.safeParse(input);
  if (!parsed.success) {
    return fail("Check the marked fields.", z.flattenError(parsed.error).fieldErrors);
  }
  const { defaultCurrency, priceVerificationIntervalDays } = parsed.data;
  return (
    (await upsertSettings([
      {
        key: SETTING_KEYS.defaultCurrency,
        value: defaultCurrency,
        description: "Default 3-letter ISO currency code for new products.",
      },
      {
        key: SETTING_KEYS.priceVerificationIntervalDays,
        value: priceVerificationIntervalDays,
        description: "Days before a manual price check is flagged as needing re-verification.",
      },
    ])) ?? { ok: true, data: undefined, message: "Catalog defaults saved." }
  );
}

export async function saveAutomationDefaults(input: unknown): Promise<ActionResult> {
  const parsed = automationDefaultsSchema.safeParse(input);
  if (!parsed.success) {
    return fail("Check the marked fields.", z.flattenError(parsed.error).fieldErrors);
  }
  const { defaultKeywords, defaultPrivateReplyTemplate, defaultAffiliateDisclosure } = parsed.data;
  return (
    (await upsertSettings([
      {
        key: SETTING_KEYS.defaultKeywords,
        value: defaultKeywords,
        description: "Default trigger keywords pre-filled for new automations.",
      },
      {
        key: SETTING_KEYS.defaultPrivateReplyTemplate,
        value: defaultPrivateReplyTemplate,
        description: "Default private DM reply template pre-filled for new automations.",
      },
      {
        key: SETTING_KEYS.defaultAffiliateDisclosure,
        value: defaultAffiliateDisclosure,
        description: "Default disclosure text for templates and manual sharing.",
      },
    ])) ?? { ok: true, data: undefined, message: "Automation defaults saved." }
  );
}

export async function saveWhatsappSettings(input: unknown): Promise<ActionResult> {
  const parsed = whatsappSettingsSchema.safeParse(input);
  if (!parsed.success) {
    return fail("Check the marked fields.", z.flattenError(parsed.error).fieldErrors);
  }
  return (
    (await upsertSettings([
      {
        key: SETTING_KEYS.whatsappChannelUrl,
        value: parsed.data.whatsappChannelUrl,
        description: "Optional WhatsApp Channel or community URL for manual sharing.",
      },
    ])) ?? { ok: true, data: undefined, message: "WhatsApp settings saved." }
  );
}

export async function saveRetentionSettings(input: unknown): Promise<ActionResult> {
  const parsed = retentionSettingsSchema.safeParse(input);
  if (!parsed.success) {
    return fail("Check the marked fields.", z.flattenError(parsed.error).fieldErrors);
  }
  const { webhooksRetentionDays, messagesRetentionDays, auditRetentionDays } = parsed.data;
  return (
    (await upsertSettings([
      {
        key: SETTING_KEYS.webhooksRetentionDays,
        value: webhooksRetentionDays,
        description: "Days to keep raw webhook events before cleanup.",
      },
      {
        key: SETTING_KEYS.messagesRetentionDays,
        value: messagesRetentionDays,
        description: "Days to keep message logs before cleanup.",
      },
      {
        key: SETTING_KEYS.auditRetentionDays,
        value: auditRetentionDays,
        description: "Days to keep audit log entries before scheduled or manual cleanup.",
      },
    ])) ?? { ok: true, data: undefined, message: "Retention settings saved." }
  );
}

export async function getRetentionPreview(): Promise<RetentionPreview> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_retention_preview");
  if (error || !data[0]) {
    throw new Error("Could not load retention preview.", { cause: error });
  }
  const row = data[0];
  return {
    webhooksRetentionDays: row.webhooks_retention_days,
    messagesRetentionDays: row.messages_retention_days,
    auditRetentionDays: row.audit_retention_days,
    expiredWebhookEvents: Number(row.expired_webhook_events),
    expiredMessageLogs: Number(row.expired_message_logs),
    expiredMessageJobs: Number(row.expired_message_jobs),
    expiredAuditLogs: Number(row.expired_audit_logs),
  };
}

export async function purgeExpiredEventData(): Promise<ActionResult<PurgeResult>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("purge_expired_event_data");
  if (error || !data[0]) {
    console.error("[settings] purge", error?.message);
    return fail("Could not purge expired event data. Try again.");
  }
  const row = data[0];
  const result: PurgeResult = {
    webhookEventsDeleted: Number(row.webhook_events_deleted),
    messageLogsDeleted: Number(row.message_logs_deleted),
    messageJobsDeleted: Number(row.message_jobs_deleted),
    auditLogsDeleted: Number(row.audit_logs_deleted),
  };
  const total =
    result.webhookEventsDeleted +
    result.messageLogsDeleted +
    result.messageJobsDeleted +
    result.auditLogsDeleted;
  return {
    ok: true,
    data: result,
    message:
      total === 0
        ? "No expired records to delete."
        : `Deleted ${result.webhookEventsDeleted} webhook events, ${result.messageLogsDeleted} message logs, ${result.messageJobsDeleted} completed jobs, and ${result.auditLogsDeleted} audit entries.`,
  };
}
