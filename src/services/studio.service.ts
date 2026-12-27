import "server-only";

import { z } from "zod";

import {
  checkAutomation,
  type AutomationLink,
  type AutomationProduct,
} from "@/lib/automations/checks";
import {
  createReelPublicId,
  createReelVideoUploadTicket,
  deleteCloudinaryReelVideo,
  getReelVideoDeliveryUrl,
  verifyCloudinaryVideo,
  type CloudinaryVideoDeliveryType,
  type ReelVideoUploadTicket,
} from "@/lib/cloudinary/video";
import { isCloudinaryConfigured } from "@/lib/cloudinary/server";
import { CONTENT_PUBLISH_PERMISSION, REEL_VIDEO_LIMITS, SETTING_KEYS } from "@/lib/constants/domain";
import { computeAutoScheduleSlots, normalizeDailySlots } from "@/lib/studio/scheduler";
import { createClient } from "@/lib/supabase/server";
import {
  STUDIO_PAGE_SIZE,
  autoScheduleSchema,
  parseIstDateTimeToUtcIso,
  rescheduleReelSchema,
  saveScheduledReelSchema,
  startReelUploadSchema,
  studioSettingsSchema,
  type StudioListParams,
} from "@/lib/validations/studio";
import type { ActionResult } from "@/types/action";
import type { Json, Tables } from "@/types/database";

export type StudioSettings = {
  enabled: boolean;
  dailySlots: string[];
  maxDailyReels: number;
  retentionHours: number;
  missedWindowHours: number;
  maxRetries: number;
};

export type ScheduledReel = Tables<"scheduled_reels">;
export type ReelPublishLog = Tables<"reel_publish_logs">;

export type ScheduledReelListItem = ScheduledReel & {
  product: Pick<Tables<"products">, "id" | "name" | "product_code" | "archived_at"> | null;
};

export type StudioSummary = {
  queuedCount: number;
  draftCount: number;
  publishedCount: number;
  failedCount: number;
  manualCleanupCount: number;
  stagingBytes: number;
  stagingVideos: number;
  cloudinaryConfigured: boolean;
  canPublish: boolean;
};

export type StudioDetail = {
  reel: ScheduledReel;
  product: AutomationProduct | null;
  link: AutomationLink | null;
  previewUrl: string | null;
  logs: ReelPublishLog[];
};

const PRODUCT_FIELDS =
  "id, name, product_code, display_price, currency, price_last_verified_at, is_active, archived_at";
const LINK_FIELDS =
  "id, product_id, retailer, affiliate_url, allowed_channels, is_active, verification_status";

const fail = (error: string, fieldErrors?: Record<string, string[]>): ActionResult<never> => ({
  ok: false,
  error,
  fieldErrors,
});

export async function getStudioSummary(account: {
  id: string;
  permissions: string[];
  is_active: boolean;
} | null): Promise<StudioSummary> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("scheduled_reels")
    .select("status, cloudinary_bytes, cloudinary_public_id, cloudinary_deleted_at, created_at");
  if (error) throw new Error("Could not load Content Studio summary.", { cause: error });

  let queuedCount = 0;
  let draftCount = 0;
  let publishedCount = 0;
  let failedCount = 0;
  let manualCleanupCount = 0;
  let stagingBytes = 0;
  let stagingVideos = 0;
  const staleCutoff = Date.now() - 24 * 60 * 60 * 1000;

  for (const row of data) {
    if (["scheduled", "creating_container", "processing", "publishing", "unknown"].includes(row.status)) {
      queuedCount += 1;
    } else if (row.status === "draft") {
      draftCount += 1;
    } else if (row.status === "published") {
      publishedCount += 1;
    } else if (row.status === "failed") {
      failedCount += 1;
    }
    if (row.cloudinary_public_id && !row.cloudinary_deleted_at) {
      stagingVideos += 1;
      stagingBytes += Number(row.cloudinary_bytes ?? 0);
      if (
        row.status === "cancelled" ||
        (row.status === "uploading" && Date.parse(row.created_at) <= staleCutoff)
      ) {
        manualCleanupCount += 1;
      }
    }
  }

  return {
    queuedCount,
    draftCount,
    publishedCount,
    failedCount,
    manualCleanupCount,
    stagingBytes,
    stagingVideos,
    cloudinaryConfigured: isCloudinaryConfigured(),
    canPublish: Boolean(account?.is_active && account.permissions.includes(CONTENT_PUBLISH_PERMISSION)),
  };
}

export async function getStudioSettings(): Promise<StudioSettings> {
  const supabase = await createClient();
  const keys = [
    SETTING_KEYS.studioEnabled,
    SETTING_KEYS.studioDailySlots,
    SETTING_KEYS.studioMaxDailyReels,
    SETTING_KEYS.studioRetentionHours,
    SETTING_KEYS.studioMissedWindowHours,
    SETTING_KEYS.studioMaxRetries,
  ];
  const { data, error } = await supabase.from("settings").select("key, value").in("key", keys);
  if (error) throw new Error("Could not load Content Studio settings.", { cause: error });
  const map = new Map(data.map((r) => [r.key, r.value]));
  const num = (v: Json | undefined, fallback: number, min: number, max: number) => {
    const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
    return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
  };
  const rawSlots = map.get(SETTING_KEYS.studioDailySlots);
  const slots = Array.isArray(rawSlots)
    ? normalizeDailySlots(rawSlots.filter((s): s is string => typeof s === "string"))
    : [];
  return {
    enabled: map.get(SETTING_KEYS.studioEnabled) !== false,
    dailySlots: slots.length > 0 ? slots : ["10:00", "14:00", "19:00"],
    maxDailyReels: num(map.get(SETTING_KEYS.studioMaxDailyReels), 3, 1, 25),
    retentionHours: num(map.get(SETTING_KEYS.studioRetentionHours), 24, 24, 720),
    missedWindowHours: num(map.get(SETTING_KEYS.studioMissedWindowHours), 6, 1, 168),
    maxRetries: num(map.get(SETTING_KEYS.studioMaxRetries), 5, 1, 10),
  };
}

export async function setStudioEnabled(enabled: boolean): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.from("settings").upsert(
    {
      key: SETTING_KEYS.studioEnabled,
      value: enabled,
      description: "Global Content Studio publishing switch (false pauses automatic publishing).",
    },
    { onConflict: "key" },
  );
  if (error) return fail("Could not update Content Studio pause state.");
  return {
    ok: true,
    data: undefined,
    message: enabled ? "Content Studio publishing resumed." : "Content Studio publishing paused.",
  };
}

export async function saveStudioSettings(input: unknown): Promise<ActionResult<StudioSettings>> {
  const parsed = studioSettingsSchema.safeParse(input);
  if (!parsed.success) {
    return fail("Check the highlighted settings.", z.flattenError(parsed.error).fieldErrors);
  }
  const s = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.from("settings").upsert(
    [
      {
        key: SETTING_KEYS.studioEnabled,
        value: s.enabled,
        description: "Global Content Studio publishing switch (false pauses automatic publishing).",
      },
      {
        key: SETTING_KEYS.studioDailySlots,
        value: s.dailySlots,
        description: "Default daily Reel publishing slots in Asia/Kolkata (HH:mm).",
      },
      {
        key: SETTING_KEYS.studioMaxDailyReels,
        value: s.maxDailyReels,
        description: "Maximum Reels auto-scheduled per day.",
      },
      {
        key: SETTING_KEYS.studioRetentionHours,
        value: s.retentionHours,
        description: "Hours to keep Cloudinary staging video after verified publication (minimum 24).",
      },
      {
        key: SETTING_KEYS.studioMissedWindowHours,
        value: s.missedWindowHours,
        description: "Hold scheduled Reels for manual review if missed by more than this many hours.",
      },
      {
        key: SETTING_KEYS.studioMaxRetries,
        value: s.maxRetries,
        description: "Default maximum publishing retry attempts per Reel.",
      },
    ],
    { onConflict: "key" },
  );
  if (error) return fail("Could not save Content Studio settings.");
  return { ok: true, data: s, message: "Content Studio settings saved." };
}

export async function listScheduledReels(params: StudioListParams): Promise<{
  rows: ScheduledReelListItem[];
  total: number;
  page: number;
  pageCount: number;
}> {
  const supabase = await createClient();
  const from = (params.page - 1) * STUDIO_PAGE_SIZE;
  let query = supabase
    .from("scheduled_reels")
    .select("*, product:products!scheduled_reels_product_id_fkey(id, name, product_code, archived_at)", {
      count: "exact",
    })
    .range(from, from + STUDIO_PAGE_SIZE - 1);

  if (params.status) {
    query = query.eq("status", params.status);
  } else if (params.tab === "queue") {
    query = query.in("status", [
      "draft",
      "scheduled",
      "creating_container",
      "processing",
      "publishing",
      "failed",
      "unknown",
    ]);
  } else if (params.tab === "calendar") {
    query = query
      .in("status", ["scheduled", "creating_container", "processing", "publishing", "published", "failed", "unknown"])
      .not("scheduled_for", "is", null)
      .limit(200);
  } else if (params.tab === "cleanup") {
    query = query
      .not("cloudinary_public_id", "is", null)
      .is("cloudinary_deleted_at", null)
      .in("status", ["cancelled", "uploading"]);
  } else if (params.tab === "published") {
    query = query.eq("status", "published");
  }

  if (params.q) {
    const safe = params.q.replace(/[\\%_]/g, "\\$&");
    query = query.or(`title.ilike.%${safe}%,caption.ilike.%${safe}%`);
  }

  query =
    params.tab === "calendar"
      ? query.order("scheduled_for", { ascending: true, nullsFirst: false })
      : params.tab === "published"
        ? query.order("published_at", { ascending: false, nullsFirst: false })
        : query.order("created_at", { ascending: false });

  const { data, error, count } = await query;
  if (params.page > 1 && (error?.code === "PGRST103" || data?.length === 0)) {
    return listScheduledReels({ ...params, page: 1 });
  }
  if (error) throw new Error("Could not load scheduled reels.", { cause: error });

  const total = count ?? 0;
  return {
    rows: data as unknown as ScheduledReelListItem[],
    total,
    page: params.page,
    pageCount: Math.max(1, Math.ceil(total / STUDIO_PAGE_SIZE)),
  };
}

export async function getScheduledReel(id: string): Promise<StudioDetail | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const supabase = await createClient();
  const { data: reel, error } = await supabase
    .from("scheduled_reels")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error("Could not load scheduled reel.", { cause: error });
  if (!reel) return null;

  const [productRes, linkRes, logsRes] = await Promise.all([
    reel.product_id
      ? supabase.from("products").select(PRODUCT_FIELDS).eq("id", reel.product_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    reel.affiliate_link_id
      ? supabase
          .from("affiliate_links")
          .select(LINK_FIELDS)
          .eq("id", reel.affiliate_link_id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    supabase
      .from("reel_publish_logs")
      .select("*")
      .eq("scheduled_reel_id", reel.id)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  if (productRes.error || linkRes.error || logsRes.error) {
    throw new Error("Could not load reel details.", {
      cause: productRes.error ?? linkRes.error ?? logsRes.error,
    });
  }

  const previewUrl =
    reel.cloudinary_public_id && !reel.cloudinary_deleted_at && reel.cloudinary_format
      ? await getReelVideoDeliveryUrl(
          reel.cloudinary_public_id,
          reel.cloudinary_format,
          reel.cloudinary_delivery_type as CloudinaryVideoDeliveryType,
        )
      : null;

  return {
    reel,
    product: productRes.data,
    link: linkRes.data,
    previewUrl,
    logs: logsRes.data ?? [],
  };
}

export async function getStudioOptions(): Promise<{
  products: AutomationProduct[];
  links: AutomationLink[];
  automationsEnabled: boolean;
}> {
  const supabase = await createClient();
  const [productsRes, linksRes, settingRes] = await Promise.all([
    supabase
      .from("products")
      .select(PRODUCT_FIELDS)
      .is("archived_at", null)
      .order("name")
      .limit(1000),
    supabase
      .from("affiliate_links")
      .select(LINK_FIELDS)
      .order("created_at", { ascending: false })
      .limit(1000),
    supabase.from("settings").select("value").eq("key", "automations.enabled").maybeSingle(),
  ]);

  if (productsRes.error || linksRes.error || settingRes.error) {
    throw new Error("Could not load Content Studio options.", {
      cause: productsRes.error ?? linksRes.error ?? settingRes.error,
    });
  }

  return {
    products: productsRes.data,
    links: linksRes.data,
    automationsEnabled: settingRes.data?.value === true,
  };
}

export async function createReelVideoUpload(
  input: unknown,
  userId: string,
): Promise<ActionResult<{ reelId: string; ticket: ReelVideoUploadTicket }>> {
  const parsed = startReelUploadSchema.safeParse(input);
  if (!parsed.success) {
    return fail("Please check the video file requirements.", z.flattenError(parsed.error).fieldErrors);
  }
  if (!isCloudinaryConfigured()) {
    return fail("Cloudinary is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.");
  }

  const supabase = await createClient();
  const { data: account, error: accErr } = await supabase
    .from("instagram_accounts")
    .select("id, permissions, is_active")
    .eq("is_active", true)
    .order("connected_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (accErr) return fail("Could not load the Instagram account.");
  if (!account) return fail("Connect an Instagram account first before uploading Reels.");

  const reelId = crypto.randomUUID();
  const publicId = createReelPublicId(account.id, reelId);
  const ticket = createReelVideoUploadTicket(publicId, { deliveryType: "authenticated" });
  if (!ticket) return fail("Could not prepare the Cloudinary upload ticket.");

  const { error } = await supabase.from("scheduled_reels").insert({
    id: reelId,
    instagram_account_id: account.id,
    created_by: userId,
    title: parsed.data.title ?? null,
    cloudinary_public_id: publicId,
    cloudinary_delivery_type: ticket.deliveryType,
    cloudinary_bytes: parsed.data.sizeBytes,
    video_duration_sec: parsed.data.durationSec ?? null,
    video_width: parsed.data.width ?? null,
    video_height: parsed.data.height ?? null,
    status: "uploading",
  });

  if (error) {
    console.error("[studio] create upload reservation", error.message);
    return fail("Could not reserve the upload slot. Try again.");
  }

  return { ok: true, data: { reelId, ticket } };
}

export async function finalizeReelVideoUpload(id: string): Promise<ActionResult<ScheduledReel>> {
  const supabase = await createClient();
  const { data: reel, error } = await supabase
    .from("scheduled_reels")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error || !reel) return fail("Upload record not found.");
  if (!reel.cloudinary_public_id) return fail("Missing Cloudinary asset reference.");

  const verified = await verifyCloudinaryVideo(
    reel.cloudinary_public_id,
    reel.cloudinary_delivery_type as CloudinaryVideoDeliveryType,
  );
  if (!verified.ok) {
    return fail(verified.error);
  }

  const warnings: string[] = [];
  if (verified.video.bytes > REEL_VIDEO_LIMITS.recommendedBytes) {
    warnings.push("Large video (>50 MB) may use extra Cloudinary credits.");
  }
  if (
    verified.video.durationSec !== null &&
    (verified.video.durationSec < REEL_VIDEO_LIMITS.minDurationSec ||
      verified.video.durationSec > REEL_VIDEO_LIMITS.maxDurationSec)
  ) {
    warnings.push(
      `Duration is ${verified.video.durationSec}s (Instagram Reels typically require 3–90s).`,
    );
  }

  const { data: updated, error: updErr } = await supabase
    .from("scheduled_reels")
    .update({
      status: "draft",
      cloudinary_format: verified.video.format,
      cloudinary_bytes: verified.video.bytes,
      video_duration_sec: verified.video.durationSec ?? reel.video_duration_sec,
      video_width: verified.video.width ?? reel.video_width,
      video_height: verified.video.height ?? reel.video_height,
    })
    .eq("id", id)
    .select("*")
    .single();
  if (updErr) return fail("Could not finalize the uploaded video.");

  return {
    ok: true,
    data: updated,
    message: warnings.length > 0 ? `Uploaded as draft. ${warnings.join(" ")}` : "Video uploaded and ready to schedule.",
  };
}

export async function cancelReelVideoUpload(id: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: reel } = await supabase
    .from("scheduled_reels")
    .select("id, status, cloudinary_public_id, cloudinary_delivery_type, cloudinary_deleted_at")
    .eq("id", id)
    .maybeSingle();
  if (!reel || reel.status !== "uploading") return { ok: true, data: undefined };

  if (reel.cloudinary_public_id && !reel.cloudinary_deleted_at) {
    await deleteCloudinaryReelVideo(
      reel.cloudinary_public_id,
      reel.cloudinary_delivery_type as CloudinaryVideoDeliveryType,
    );
  }
  await supabase.from("scheduled_reels").delete().eq("id", id).eq("status", "uploading");
  return { ok: true, data: undefined };
}

export async function saveScheduledReel(
  id: string,
  input: unknown,
): Promise<ActionResult<{ id: string; warnings: string[] }>> {
  const parsed = saveScheduledReelSchema.safeParse(input);
  if (!parsed.success) {
    return fail("Please fix the highlighted fields.", z.flattenError(parsed.error).fieldErrors);
  }
  const values = parsed.data;
  const supabase = await createClient();

  const { data: existing, error: loadErr } = await supabase
    .from("scheduled_reels")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (loadErr || !existing) return fail("This reel no longer exists.");
  if (!["draft", "scheduled", "failed"].includes(existing.status)) {
    return fail(`Cannot edit a reel while it is "${existing.status}".`);
  }
  if (values.mode === "scheduled" && (!existing.cloudinary_public_id || existing.cloudinary_deleted_at)) {
    return fail("Video file is no longer in Cloudinary. Upload a new video before scheduling.");
  }

  let warnings: string[] = [];
  if (values.productId && values.affiliateLinkId && values.autoEnableAutomation) {
    const [prodRes, linkRes] = await Promise.all([
      supabase.from("products").select(PRODUCT_FIELDS).eq("id", values.productId).maybeSingle(),
      supabase
        .from("affiliate_links")
        .select(LINK_FIELDS)
        .eq("id", values.affiliateLinkId)
        .maybeSingle(),
    ]);
    if (prodRes.error || linkRes.error) return fail("Could not validate product and affiliate link.");
    if (!prodRes.data) return fail("Please fix the highlighted fields.", { productId: ["Product not found"] });
    if (!linkRes.data || linkRes.data.product_id !== prodRes.data.id) {
      return fail("Please fix the highlighted fields.", {
        affiliateLinkId: ["Choose one of this product's affiliate links"],
      });
    }

    const check = checkAutomation(
      {
        keywords: values.keywords,
        matchMode: values.matchMode,
        publicReply: values.publicReplyEnabled ? values.publicReplyTemplate : null,
        privateReply: values.privateReplyTemplate ?? "",
      },
      {
        reel: {
          id: existing.id,
          caption: values.caption,
          permalink: null,
          published_at: null,
          product_id: values.productId,
          missing_since: null,
          is_comment_enabled: true,
        },
        product: prodRes.data,
        link: linkRes.data,
        others: [],
      },
    );
    const blockingErrors = check.errors.filter((e) => e.field !== "reelId");
    if (blockingErrors.length > 0) {
      const fieldErrors: Record<string, string[]> = {};
      for (const err of blockingErrors) {
        (fieldErrors[err.field] ??= []).push(err.message);
      }
      return fail("Fix the comment-to-DM automation rules before saving.", fieldErrors);
    }
    warnings = check.warnings;
  }

  const scheduledForUtc =
    values.mode === "scheduled"
      ? parseIstDateTimeToUtcIso(values.scheduledForIst)
      : values.scheduledForIst
        ? parseIstDateTimeToUtcIso(values.scheduledForIst)
        : null;

  const { error: updErr } = await supabase
    .from("scheduled_reels")
    .update({
      title: values.title,
      caption: values.caption,
      hashtags: values.hashtags,
      share_to_feed: values.shareToFeed,
      thumb_offset_ms: values.thumbOffsetMs,
      status: values.mode,
      scheduled_for: scheduledForUtc,
      next_attempt_at: values.mode === "scheduled" ? scheduledForUtc : null,
      error_code: null,
      last_error: null,
      product_id: values.productId,
      affiliate_link_id: values.affiliateLinkId,
      auto_enable_automation: values.autoEnableAutomation,
      automation_name: values.autoEnableAutomation ? values.automationName : null,
      trigger_keywords: values.autoEnableAutomation ? values.keywords : [],
      match_mode: values.matchMode,
      public_reply_template:
        values.autoEnableAutomation && values.publicReplyEnabled ? values.publicReplyTemplate : null,
      private_reply_template: values.autoEnableAutomation ? values.privateReplyTemplate : null,
      automation_activation_status: values.autoEnableAutomation ? "pending" : "not_requested",
      automation_activation_error: null,
    })
    .eq("id", id);

  if (updErr) {
    console.error("[studio] save scheduled reel", updErr.message);
    return fail("Could not save reel settings. Check your inputs and try again.");
  }

  return {
    ok: true,
    data: { id, warnings },
    message: values.mode === "scheduled" ? "Reel scheduled for publishing." : "Draft saved.",
  };
}

export async function cancelScheduledReel(id: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: reel, error } = await supabase
    .from("scheduled_reels")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error || !reel) return fail("This reel no longer exists.");
  if (!["draft", "scheduled", "failed", "uploading"].includes(reel.status)) {
    return fail(`Cannot cancel a reel while it is "${reel.status}".`);
  }

  // Critical cleanup rule: cancelled uploads require EXPLICIT admin confirmation
  // before deleting the temporary Cloudinary asset.
  const { error: updErr } = await supabase
    .from("scheduled_reels")
    .update({
      status: "cancelled",
      next_attempt_at: null,
      locked_at: null,
    })
    .eq("id", id);
  if (updErr) return fail("Could not cancel this reel.");

  return {
    ok: true,
    data: undefined,
    message:
      reel.cloudinary_public_id && !reel.cloudinary_deleted_at
        ? "Reel cancelled. Confirm video deletion under Content Studio → Cleanup Queue when ready."
        : "Reel cancelled.",
  };
}

/** Explicit admin-confirmed deletion of a cancelled/abandoned staging video in Cloudinary. */
export async function confirmDeleteStagingVideo(id: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: reel, error } = await supabase
    .from("scheduled_reels")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error || !reel) return fail("Reel record not found.");
  if (!reel.cloudinary_public_id || reel.cloudinary_deleted_at) {
    return { ok: true, data: undefined, message: "Staging video is already removed." };
  }
  if (!["cancelled", "uploading"].includes(reel.status)) {
    return fail(
      `Refused: cannot manually delete video while reel status is "${reel.status}". Only cancelled or abandoned uploads allow manual cleanup.`,
    );
  }
  // Never delete an asset referenced by another active job.
  const { data: shared, error: sharedErr } = await supabase
    .from("scheduled_reels")
    .select("id")
    .eq("cloudinary_public_id", reel.cloudinary_public_id)
    .is("cloudinary_deleted_at", null)
    .neq("id", reel.id)
    .not("status", "in", "(published,cancelled)")
    .limit(1);
  if (sharedErr) return fail("Could not verify asset references.");
  if (shared && shared.length > 0) {
    return fail("Refused: this Cloudinary asset is referenced by another active publishing job.");
  }

  const res = await deleteCloudinaryReelVideo(
    reel.cloudinary_public_id,
    reel.cloudinary_delivery_type as CloudinaryVideoDeliveryType,
  );
  if (!res.ok) {
    return fail(res.error ?? "Cloudinary failed to delete the video.");
  }
  await supabase
    .from("scheduled_reels")
    .update({
      cloudinary_deleted_at: new Date().toISOString(),
      cloudinary_delete_error: null,
      status: reel.status === "uploading" ? "cancelled" : reel.status,
    })
    .eq("id", id);

  return {
    ok: true,
    data: undefined,
    message: "Temporary Cloudinary video deleted. Metadata history preserved permanently.",
  };
}

/** Retries ONLY comment-to-DM automation activation on an already-published Reel. */
export async function retryReelAutomation(id: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("retry_reel_automation_activation", {
    p_scheduled_reel_id: id,
  });
  if (error || !data?.[0]) {
    return fail(error?.message ?? "Could not retry automation activation.");
  }
  const row = data[0];
  if (row.automation_activation_status === "active") {
    return { ok: true, data: undefined, message: "Comment-to-DM automation activated without republishing." };
  }
  return fail(row.error_message ?? "Automation guard still blocks activation. Fix the product/link rules first.");
}

/** Quick reschedule for draft, scheduled, or failed reels. */
export async function rescheduleReel(input: unknown): Promise<ActionResult> {
  const parsed = rescheduleReelSchema.safeParse(input);
  if (!parsed.success) return fail("Choose a valid date and time (IST).");
  const utc = parseIstDateTimeToUtcIso(parsed.data.scheduledForIst);
  if (!utc) return fail("Choose a valid date and time (IST).");

  const supabase = await createClient();
  const { data: reel } = await supabase
    .from("scheduled_reels")
    .select("status, cloudinary_public_id, cloudinary_deleted_at")
    .eq("id", parsed.data.id)
    .maybeSingle();
  if (!reel) return fail("Reel not found.");
  if (!["draft", "scheduled", "failed"].includes(reel.status)) {
    return fail(`Cannot reschedule a reel in status "${reel.status}".`);
  }
  if (!reel.cloudinary_public_id || reel.cloudinary_deleted_at) {
    return fail("Temporary Cloudinary video is missing; cannot reschedule.");
  }

  const { error } = await supabase
    .from("scheduled_reels")
    .update({
      status: "scheduled",
      scheduled_for: utc,
      next_attempt_at: utc,
      locked_at: null,
      error_code: null,
      last_error: null,
    })
    .eq("id", parsed.data.id);
  if (error) return fail("Could not reschedule reel.");
  return { ok: true, data: undefined, message: "Reel rescheduled." };
}

/** Automatically bulk-schedules ready drafts into the next available IST slots. */
export async function autoScheduleDraftReels(input: unknown): Promise<ActionResult<{ scheduled: number }>> {
  const parsed = autoScheduleSchema.safeParse(input);
  if (!parsed.success) return fail("Invalid auto-schedule parameters.");

  const settings = await getStudioSettings();
  const supabase = await createClient();

  let draftsQuery = supabase
    .from("scheduled_reels")
    .select("id")
    .eq("status", "draft")
    .not("cloudinary_public_id", "is", null)
    .is("cloudinary_deleted_at", null)
    .order("created_at", { ascending: true })
    .limit(100);
  if (parsed.data.reelIds && parsed.data.reelIds.length > 0) {
    draftsQuery = draftsQuery.in("id", parsed.data.reelIds);
  }

  const [draftsRes, existingRes] = await Promise.all([
    draftsQuery,
    supabase
      .from("scheduled_reels")
      .select("scheduled_for")
      .in("status", ["scheduled", "creating_container", "processing", "publishing", "published", "unknown"])
      .not("scheduled_for", "is", null),
  ]);
  if (draftsRes.error || existingRes.error) {
    return fail("Could not load drafts or existing schedules.");
  }
  const drafts = draftsRes.data ?? [];
  if (drafts.length === 0) {
    return fail("No ready drafts available to auto-schedule.");
  }

  const slots = computeAutoScheduleSlots({
    count: drafts.length,
    dailySlots: settings.dailySlots,
    maxDailyReels: settings.maxDailyReels,
    existingScheduledIso: (existingRes.data ?? [])
      .map((r) => r.scheduled_for)
      .filter((d): d is string => Boolean(d)),
    startDateIst: parsed.data.startDateIst,
  });

  if (slots.length < drafts.length) {
    return fail("Not enough available slots in the next year to schedule all drafts.");
  }

  let scheduled = 0;
  for (let i = 0; i < drafts.length; i += 1) {
    const iso = slots[i]!;
    const { error } = await supabase
      .from("scheduled_reels")
      .update({
        status: "scheduled",
        scheduled_for: iso,
        next_attempt_at: iso,
        max_attempts: settings.maxRetries,
        error_code: null,
        last_error: null,
      })
      .eq("id", drafts[i]!.id)
      .eq("status", "draft");
    if (!error) scheduled += 1;
  }

  return {
    ok: true,
    data: { scheduled },
    message: `Auto-scheduled ${scheduled} draft reel${scheduled === 1 ? "" : "s"} across ${settings.dailySlots.join(", ")} IST slots.`,
  };
}
