import {
  destroyCloudinaryVideo,
  isValidReelStagingPublicId,
  type CloudinaryVideoDeliveryType,
} from "../cloudinary/video.ts";
import { AppError, failure, reply, requireCron } from "./http.ts";
import { logStep } from "./log.ts";
import { type CloudinaryEnv } from "./publish-reels.ts";
import type { Deps } from "./types.ts";

export type CleanupCandidate = {
  id: string;
  cloudinary_public_id: string;
  cloudinary_delivery_type: CloudinaryVideoDeliveryType;
  cloudinary_format: string | null;
  status: string;
  ig_media_id: string | null;
  published_at: string | null;
  publication_verified_at: string | null;
};

export type CleanupDb = {
  listCandidates(limit?: number): Promise<CleanupCandidate[]>;
  recordResult(id: string, deleted: boolean, error?: string | null): Promise<void>;
};

export function handleCleanupReelVideos(
  request: Request,
  deps: Deps,
  cleanupDb: CleanupDb,
  cloudinary: CloudinaryEnv | null,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  return (async () => {
    try {
      requireCron(request, deps);
      if (!cloudinary) {
        throw new AppError(
          503,
          "Cloudinary Edge Function secrets are missing (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET)",
        );
      }
      const result = await cleanupReelVideos(deps.now(), cleanupDb, cloudinary, fetchImpl);
      return reply({ ok: true, data: result });
    } catch (error) {
      return failure(error);
    }
  })();
}

/**
 * Deletes temporary Cloudinary video files strictly for verified published
 * reels past the retention window (minimum 24 hours).
 * Cancelled and abandoned uploads are NOT auto-deleted; they require explicit
 * admin confirmation in Content Studio.
 * Never deletes database rows, Instagram media IDs, publishing history, or automations.
 */
export async function cleanupReelVideos(
  now: Date,
  cleanupDb: CleanupDb,
  cloudinary: CloudinaryEnv,
  fetchImpl: typeof fetch = fetch,
  retentionHours = 24,
) {
  const safeRetentionMs = Math.max(retentionHours, 24) * 60 * 60 * 1000;
  const candidates = await cleanupDb.listCandidates(10);
  const stats = { checked: candidates.length, deleted: 0, skipped: 0, failed: 0 };

  for (const row of candidates) {
    // Defense-in-depth: strictly allow ONLY verified published reels in reels-staging namespace
    // whose `publication_verified_at` is at least retentionHours old.
    if (
      row.status !== "published" ||
      !row.ig_media_id ||
      !row.publication_verified_at ||
      !isValidReelStagingPublicId(row.cloudinary_public_id) ||
      now.getTime() < Date.parse(row.publication_verified_at) + safeRetentionMs
    ) {
      stats.skipped += 1;
      continue;
    }

    const destroyed = await destroyCloudinaryVideo({
      cloudName: cloudinary.cloudName,
      apiKey: cloudinary.apiKey,
      apiSecret: cloudinary.apiSecret,
      publicId: row.cloudinary_public_id,
      deliveryType: row.cloudinary_delivery_type,
      fetchImpl,
      nowUnixSeconds: Math.floor(now.getTime() / 1000),
    });

    await cleanupDb.recordResult(row.id, destroyed.ok, destroyed.ok ? null : destroyed.error);
    if (destroyed.ok) {
      stats.deleted += 1;
      logStep("cloudinary_video_deleted", { reel_id: row.id, result: destroyed.result });
    } else {
      stats.failed += 1;
      logStep("cloudinary_video_delete_failed", { reel_id: row.id, error: destroyed.error }, "error");
    }
  }

  return stats;
}
