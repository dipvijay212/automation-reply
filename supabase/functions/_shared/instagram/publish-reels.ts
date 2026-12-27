import {
  buildCloudinaryVideoDeliveryUrl,
  type CloudinaryVideoDeliveryType,
} from "../cloudinary/video.ts";
import { retryTime } from "./backoff.ts";
import { watched } from "./health.ts";
import {
  AppError,
  adminPost,
  describe,
  failure,
  isRateLimit,
  reply,
  requireConnection,
  requireCron,
} from "./http.ts";
import { logStep } from "./log.ts";
import { CONTENT_PUBLISH_PERMISSION, MetaApiError, MetaNoAnswerError } from "./meta.ts";
import type { Connection, Deps } from "./types.ts";

const MINUTE = 60 * 1000;
const MAX_PROCESSING_WAIT_MS = 30 * MINUTE;

export type ScheduledReelRow = {
  id: string;
  instagram_account_id: string;
  caption: string | null;
  hashtags: string[];
  share_to_feed: boolean;
  thumb_offset_ms: number | null;
  cloudinary_public_id: string | null;
  cloudinary_format: string | null;
  cloudinary_delivery_type: CloudinaryVideoDeliveryType;
  cloudinary_deleted_at: string | null;
  status: string;
  scheduled_for: string | null;
  attempts: number;
  max_attempts: number;
  ig_container_id: string | null;
  publish_started_at: string | null;
  ig_media_id: string | null;
  publication_verified_at?: string | null;
  updated_at: string;
  created_at: string;
};

export type PublishDb = {
  claimDueReels(limit?: number): Promise<ScheduledReelRow[]>;
  getReelById(id: string): Promise<ScheduledReelRow | null>;
  updateReel(id: string, patch: Record<string, unknown>): Promise<void>;
  beginPublish(id: string, attempt: number): Promise<boolean>;
  recordPublished(input: {
    scheduledReelId: string;
    igMediaId: string;
    permalink: string | null;
    publishedAt: string;
    caption: string | null;
    verified: boolean;
  }): Promise<{
    published_reel_id: string;
    automation_id: string | null;
    automation_activation_status: string;
    publication_verified_at: string | null;
  }>;
  log(
    id: string,
    step: string,
    status: "info" | "ok" | "warning" | "error",
    message: string,
    details?: Record<string, unknown>,
  ): Promise<void>;
};

export type CloudinaryEnv = {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
};

export function composeReelCaption(caption: string | null, hashtags: readonly string[]): string | null {
  const base = (caption ?? "").trim();
  const tags = hashtags
    .map((h) => h.trim().replace(/^#+/, ""))
    .filter(Boolean)
    .map((h) => `#${h}`);
  const missingTags = tags.filter((tag) => !base.toLowerCase().includes(tag.toLowerCase()));
  const combined = [base, missingTags.join(" ")].filter(Boolean).join("\n\n").trim();
  return combined ? combined.slice(0, 2200) : null;
}

function isUnclearPublishError(error: unknown): boolean {
  if (error instanceof MetaNoAnswerError) return true;
  if (error instanceof MetaApiError) return error.details.httpStatus >= 500;
  return false;
}

function requirePublishPermission(connection: Connection): void {
  if (!connection.permissions.includes(CONTENT_PUBLISH_PERMISSION)) {
    throw new AppError(
      409,
      `Instagram connection is missing ${CONTENT_PUBLISH_PERMISSION}. Reconnect with publishing permission enabled.`,
    );
  }
}

export function handlePublishScheduledReels(
  request: Request,
  deps: Deps,
  publishDb: PublishDb,
  cloudinary: CloudinaryEnv | null,
): Promise<Response> {
  if (request.headers.has("x-cron-secret")) {
    return (async () => {
      try {
        requireCron(request, deps);
        const result = await processScheduledReels(deps, publishDb, cloudinary);
        return reply({ ok: true, data: result });
      } catch (error) {
        return failure(error);
      }
    })();
  }

  return adminPost(request, deps, async ({ action, scheduledReelId }) => {
    const connection = await requireConnection(deps);
    requirePublishPermission(connection);

    if (action === "quota") {
      return watched(deps, connection, () =>
        deps.meta.getPublishingLimit(connection.igUserId, connection.accessToken),
      );
    }

    if (action !== "publish_now") {
      throw new AppError(400, "Unknown action");
    }
    if (typeof scheduledReelId !== "string" || !/^[0-9a-f-]{36}$/i.test(scheduledReelId)) {
      throw new AppError(400, "Invalid scheduledReelId");
    }

    const reel = await publishDb.getReelById(scheduledReelId);
    if (!reel) throw new AppError(404, "Scheduled reel not found");
    if (reel.instagram_account_id !== connection.accountId) {
      throw new AppError(409, "This reel belongs to a different Instagram account");
    }
    if (reel.status === "published") {
      // Allow manual re-verification if publication_verified_at wasn't recorded yet.
      if (!reel.publication_verified_at && reel.ig_media_id) {
        try {
          const details = await deps.meta.getMediaDetails(reel.ig_media_id, connection.accessToken);
          await publishDb.recordPublished({
            scheduledReelId: reel.id,
            igMediaId: reel.ig_media_id,
            permalink: details.permalink,
            publishedAt: details.publishedAt ?? deps.now().toISOString(),
            caption: details.caption ?? composeReelCaption(reel.caption, reel.hashtags ?? []),
            verified: true,
          });
        } catch {
          // Keep unverified; retry later.
        }
      }
      return { status: "published", igMediaId: reel.ig_media_id };
    }
    if (reel.status === "cancelled" || reel.status === "uploading") {
      throw new AppError(409, `Cannot publish a reel in status "${reel.status}"`);
    }
    if (!reel.cloudinary_public_id || reel.cloudinary_deleted_at) {
      throw new AppError(409, "Temporary Cloudinary video is no longer available");
    }

    // Move draft/failed/scheduled directly into immediate advance step.
    if (reel.status === "draft" || reel.status === "failed") {
      await publishDb.updateReel(reel.id, {
        status: reel.ig_container_id ? "processing" : "scheduled",
        scheduled_for: deps.now().toISOString(),
        next_attempt_at: null,
        locked_at: deps.now().toISOString(),
        error_code: null,
        last_error: null,
        attempts: reel.attempts >= reel.max_attempts ? 0 : reel.attempts,
      });
    } else {
      await publishDb.updateReel(reel.id, { locked_at: deps.now().toISOString() });
    }

    const refreshed = await publishDb.getReelById(reel.id);
    if (!refreshed) throw new AppError(404, "Scheduled reel not found");
    const outcome = await advanceSingleReel(deps, connection, publishDb, cloudinary, refreshed);
    return { status: outcome };
  });
}

export async function processScheduledReels(
  deps: Deps,
  publishDb: PublishDb,
  cloudinary: CloudinaryEnv | null,
) {
  const stats = { claimed: 0, advanced: 0, published: 0, failed: 0 };
  const connection = await deps.store.getConnection();
  if (!connection) return stats;
  if (
    connection.health === "token_invalid" ||
    (connection.expiresAt && new Date(connection.expiresAt) <= deps.now()) ||
    !connection.permissions.includes(CONTENT_PUBLISH_PERMISSION)
  ) {
    return stats;
  }

  const claimed = await publishDb.claimDueReels(3);
  stats.claimed = claimed.length;
  for (const reel of claimed) {
    const outcome = await advanceSingleReel(deps, connection, publishDb, cloudinary, reel);
    stats.advanced += 1;
    if (outcome === "published") stats.published += 1;
    if (outcome === "failed") stats.failed += 1;
  }
  return stats;
}

/** Advances one reel by a single non-blocking step so Edge Functions never sleep/timeout. */
export async function advanceSingleReel(
  deps: Deps,
  connection: Connection,
  publishDb: PublishDb,
  cloudinary: CloudinaryEnv | null,
  reel: ScheduledReelRow,
): Promise<"processing" | "published" | "failed" | "unknown" | "skipped"> {
  const now = deps.now();
  const inMinutes = (n: number) => new Date(now.getTime() + n * MINUTE).toISOString();

  if (reel.status === "published" || reel.ig_media_id) {
    return "skipped";
  }

  if (!reel.cloudinary_public_id || reel.cloudinary_deleted_at || !reel.cloudinary_format) {
    await failReel(
      publishDb,
      reel.id,
      "video_missing",
      "Temporary Cloudinary video is missing or already deleted.",
    );
    return "failed";
  }

  try {
    // STEP 1: Create Reels container if none exists yet.
    if (!reel.ig_container_id) {
      if (!cloudinary) {
        await failReel(
          publishDb,
          reel.id,
          "cloudinary_not_configured",
          "Cloudinary Edge Function secrets are not configured (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET).",
        );
        return "failed";
      }

      const videoUrl = await buildCloudinaryVideoDeliveryUrl({
        cloudName: cloudinary.cloudName,
        apiSecret: cloudinary.apiSecret,
        publicId: reel.cloudinary_public_id,
        format: reel.cloudinary_format,
        deliveryType: reel.cloudinary_delivery_type,
      });

      const finalCaption = composeReelCaption(reel.caption, reel.hashtags ?? []);
      await publishDb.updateReel(reel.id, { status: "creating_container" });

      const created = await watched(deps, connection, () =>
        deps.meta.createReelContainer(
          connection.igUserId,
          {
            videoUrl,
            caption: finalCaption,
            shareToFeed: reel.share_to_feed,
            thumbOffsetMs: reel.thumb_offset_ms,
          },
          connection.accessToken,
        ),
      );

      await publishDb.updateReel(reel.id, {
        status: "processing",
        ig_container_id: created.containerId,
        locked_at: null,
        next_attempt_at: inMinutes(1),
        last_error: null,
        error_code: null,
      });
      await publishDb.log(
        reel.id,
        "container_created",
        "info",
        "Instagram Reels media container created; waiting for processing.",
        { ig_container_id: created.containerId },
      );
      logStep("reel_container_created", { reel_id: reel.id, container_id: created.containerId });
      return "processing";
    }

    // STEP 2: Poll container status (also reconciles `unknown` status safely).
    const status = await watched(deps, connection, () =>
      deps.meta.getContainerStatus(reel.ig_container_id!, connection.accessToken),
    );

    if (status.statusCode === "IN_PROGRESS") {
      const waitAnchor = reel.publish_started_at ?? reel.updated_at ?? reel.created_at;
      if (now.getTime() - Date.parse(waitAnchor) > MAX_PROCESSING_WAIT_MS) {
        await failReel(
          publishDb,
          reel.id,
          "container_timeout",
          "Instagram took longer than 30 minutes to process the video. Try again with a smaller MP4 (H.264/AAC).",
        );
        return "failed";
      }
      await publishDb.updateReel(reel.id, {
        status: "processing",
        locked_at: null,
        next_attempt_at: inMinutes(1),
      });
      await publishDb.log(
        reel.id,
        "processing_poll",
        "info",
        `Container still processing (${status.statusCode}). Next check in 1 minute.`,
      );
      return "processing";
    }

    if (status.statusCode === "ERROR" || status.statusCode === "EXPIRED") {
      await failReel(
        publishDb,
        reel.id,
        status.statusCode === "EXPIRED" ? "container_expired" : "container_error",
        `Instagram rejected the video container (${status.statusCode}${status.status ? `: ${status.status}` : ""}).`,
      );
      return "failed";
    }

    if (status.statusCode === "PUBLISHED" || reel.publish_started_at !== null || reel.status === "unknown") {
      // Safe auto-reconciliation: inspect recent published media for a strong timestamp + caption match
      // before leaving the row in `unknown`. NEVER calls media_publish again!
      const reconciled = await tryReconcilePublishedReel(deps, connection, reel);
      if (reconciled) {
        await publishDb.recordPublished({
          scheduledReelId: reel.id,
          igMediaId: reconciled.ig_media_id,
          permalink: reconciled.permalink,
          publishedAt: reconciled.published_at ?? now.toISOString(),
          caption: reconciled.caption ?? composeReelCaption(reel.caption, reel.hashtags ?? []),
          verified: true,
        });
        logStep("reel_reconciled", { reel_id: reel.id, ig_media_id: reconciled.ig_media_id });
        return "published";
      }

      if (status.statusCode === "PUBLISHED") {
        await failReel(
          publishDb,
          reel.id,
          "published_id_unreconciled",
          "Instagram reports this container is already PUBLISHED, but no matching media ID was found yet. Sync Reels or try Check status again.",
          "unknown",
        );
        return "unknown";
      }
      if (reel.publish_started_at !== null || reel.status === "unknown") {
        await failReel(
          publishDb,
          reel.id,
          "publish_already_attempted",
          "A previous media_publish request may have already succeeded. Verify on Instagram / Sync Reels before taking further action — DealKhoj will not republish automatically.",
          "unknown",
        );
        return "unknown";
      }
    }

    if (status.statusCode !== "FINISHED") {
      await publishDb.updateReel(reel.id, {
        status: "processing",
        locked_at: null,
        next_attempt_at: inMinutes(1),
      });
      return "processing";
    }

    // STEP 3: Check rolling 24h publishing quota before issuing media_publish.
    const limit = await watched(deps, connection, () =>
      deps.meta.getPublishingLimit(connection.igUserId, connection.accessToken),
    );
    if (limit.quotaUsage >= limit.quotaTotal) {
      await publishDb.updateReel(reel.id, {
        status: "processing",
        locked_at: null,
        next_attempt_at: inMinutes(60),
        error_code: "quota_reached",
        last_error: `Daily Instagram publishing limit reached (${limit.quotaUsage}/${limit.quotaTotal}). Retrying in 60 minutes.`,
      });
      return "processing";
    }

    const leased = await publishDb.beginPublish(reel.id, reel.attempts);
    if (!leased) return "skipped";

    let mediaId: string;
    try {
      const published = await watched(deps, connection, () =>
        deps.meta.publishMedia(
          connection.igUserId,
          reel.ig_container_id!,
          connection.accessToken,
        ),
      );
      mediaId = published.mediaId;
    } catch (error) {
      if (isUnclearPublishError(error)) {
        await publishDb.updateReel(reel.id, {
          status: "unknown",
          locked_at: null,
          next_attempt_at: inMinutes(2),
          error_code: "publish_unclear",
          last_error:
            "Instagram did not return a clear answer during media_publish. Reconciling container status shortly.",
        });
        await publishDb.log(
          reel.id,
          "publish_unknown",
          "warning",
          "Unclear response from media_publish; scheduled reconciliation check.",
        );
        return "unknown";
      }
      throw error;
    }

    // Fetch permalink & canonical timestamp to verify live publication before starting cleanup clock.
    let permalink: string | null = null;
    let publishedAt = now.toISOString();
    let caption: string | null = composeReelCaption(reel.caption, reel.hashtags ?? []);
    let verified = false;
    try {
      const details = await deps.meta.getMediaDetails(mediaId, connection.accessToken);
      permalink = details.permalink;
      publishedAt = details.publishedAt ?? publishedAt;
      caption = details.caption ?? caption;
      verified = true;
    } catch {
      // Non-fatal: permanent mediaId is saved, but cleanup clock stays paused until verified.
    }

    await publishDb.recordPublished({
      scheduledReelId: reel.id,
      igMediaId: mediaId,
      permalink,
      publishedAt,
      caption,
      verified,
    });
    logStep("reel_published", { reel_id: reel.id, ig_media_id: mediaId });
    return "published";
  } catch (error) {
    if (error instanceof MetaApiError && isRateLimit(error)) {
      const waitMinutes = error.details.retryAfterMinutes ?? 15;
      await publishDb.updateReel(reel.id, {
        status: reel.ig_container_id ? "processing" : "scheduled",
        locked_at: null,
        next_attempt_at: inMinutes(waitMinutes),
        error_code: "rate_limited",
        last_error: describe(error),
      });
      await publishDb.log(
        reel.id,
        "publish_failed",
        "warning",
        `Rate limited by Meta; retrying in ${waitMinutes} minutes.`,
        { code: error.details.code },
      );
      return "processing";
    }

    const message =
      error instanceof MetaApiError
        ? describe(error)
        : error instanceof MetaNoAnswerError
          ? `${error.message}.`
          : error instanceof Error
            ? error.message
            : "Unexpected error while publishing reel.";

    const transient =
      error instanceof MetaNoAnswerError ||
      (error instanceof MetaApiError && error.details.httpStatus >= 500);
    if (transient && reel.attempts < reel.max_attempts) {
      const retryAt = retryTime(now, reel.attempts);
      await publishDb.updateReel(reel.id, {
        status: reel.ig_container_id ? "processing" : "scheduled",
        locked_at: null,
        next_attempt_at: retryAt,
        error_code: "transient_error",
        last_error: message,
      });
      await publishDb.log(reel.id, "publish_failed", "warning", `${message} Scheduled retry.`);
      return "processing";
    }

    await failReel(
      publishDb,
      reel.id,
      error instanceof MetaApiError ? `meta_${error.details.code ?? error.details.httpStatus}` : "publish_error",
      message,
    );
    return "failed";
  }
}

async function tryReconcilePublishedReel(
  deps: Deps,
  connection: Connection,
  reel: ScheduledReelRow,
) {
  if (!reel.publish_started_at) return null;
  const startedMs = Date.parse(reel.publish_started_at) - 2 * MINUTE;
  const expected = (composeReelCaption(reel.caption, reel.hashtags ?? []) ?? "").trim().slice(0, 80);
  try {
    const page = await deps.meta.getMediaPage(connection.igUserId, connection.accessToken, {
      limit: 10,
      allFields: true,
    });
    return (
      page.items.find((item) => {
        if (item.media_product_type !== "REELS") return false;
        if (!item.published_at || Date.parse(item.published_at) < startedMs) return false;
        const actual = (item.caption ?? "").trim();
        return expected === "" ? true : actual.startsWith(expected);
      }) ?? null
    );
  } catch {
    return null;
  }
}

async function failReel(
  publishDb: PublishDb,
  id: string,
  code: string,
  message: string,
  status: "failed" | "unknown" = "failed",
) {
  await publishDb.updateReel(id, {
    status,
    locked_at: null,
    next_attempt_at: null,
    error_code: code,
    last_error: message.slice(0, 2000),
  });
  await publishDb.log(id, status === "unknown" ? "publish_unknown" : "publish_failed", "error", message, {
    code,
  });
  logStep("reel_publish_failed", { reel_id: id, code }, "error");
}
