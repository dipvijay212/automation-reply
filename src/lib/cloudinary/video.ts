import "server-only";

import { getCloudinaryConfig, signCloudinaryParams } from "@/lib/cloudinary/server";
import { REEL_VIDEO_LIMITS } from "@/lib/constants/domain";

import {
  buildCloudinaryVideoDeliveryUrl,
  destroyCloudinaryVideo,
  isValidReelStagingPublicId,
  type CloudinaryVideoDeliveryType,
} from "../../../supabase/functions/_shared/cloudinary/video.ts";

export type { CloudinaryVideoDeliveryType };

export const REEL_STAGING_PREFIX = "reels-staging";
export const REEL_ALLOWED_FORMATS = REEL_VIDEO_LIMITS.allowedFormats.join(",");

export type ReelVideoUploadTicket = {
  uploadUrl: string;
  publicId: string;
  deliveryType: CloudinaryVideoDeliveryType;
  fields: {
    api_key: string;
    timestamp: string;
    signature: string;
    public_id: string;
    type: CloudinaryVideoDeliveryType;
    overwrite: "false";
    allowed_formats: string;
  };
};

export type VerifiedCloudinaryVideo = {
  publicId: string;
  format: "mp4" | "mov";
  bytes: number;
  durationSec: number | null;
  width: number | null;
  height: number | null;
};

/** Validates that a public_id belongs strictly inside our reels-staging namespace. */
export const isValidReelPublicId = isValidReelStagingPublicId;

/** Generates a unique Cloudinary public_id under `<CLOUDINARY_FOLDER>/reels-staging/<accountId>/<id>`. */
export function createReelPublicId(accountId: string, reelId: string): string {
  const config = getCloudinaryConfig();
  const base = `${REEL_STAGING_PREFIX}/${accountId}/${reelId}`;
  return config?.folder ? `${config.folder}/${base}` : base;
}

/** Creates signed fields so the browser uploads an MP4/MOV straight to Cloudinary `/video/upload`. */
export function createReelVideoUploadTicket(
  publicId: string,
  options: { deliveryType?: CloudinaryVideoDeliveryType; timestamp?: number } = {},
): ReelVideoUploadTicket | null {
  const config = getCloudinaryConfig();
  if (!config) return null;
  if (!isValidReelPublicId(publicId)) {
    throw new Error(`Invalid reel staging public_id: ${publicId}`);
  }

  const deliveryType = options.deliveryType ?? "authenticated";
  const timestamp = String(options.timestamp ?? Math.floor(Date.now() / 1000));
  const signedParams = {
    allowed_formats: REEL_ALLOWED_FORMATS,
    overwrite: "false",
    public_id: publicId,
    timestamp,
    type: deliveryType,
  } as const;

  const signature = signCloudinaryParams(signedParams, config.apiSecret);
  return {
    uploadUrl: `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/video/upload`,
    publicId,
    deliveryType,
    fields: {
      api_key: config.apiKey,
      timestamp,
      signature,
      public_id: publicId,
      type: deliveryType,
      overwrite: "false",
      allowed_formats: REEL_ALLOWED_FORMATS,
    },
  };
}

/** Returns a direct HTTPS delivery URL (signed for `authenticated` assets). */
export async function getReelVideoDeliveryUrl(
  publicId: string,
  format: string,
  deliveryType: CloudinaryVideoDeliveryType = "authenticated",
): Promise<string | null> {
  const config = getCloudinaryConfig();
  if (!config) return null;
  return buildCloudinaryVideoDeliveryUrl({
    cloudName: config.cloudName,
    apiSecret: config.apiSecret,
    publicId,
    format,
    deliveryType,
  });
}

/** Queries Cloudinary's Admin API to confirm the uploaded video exists and matches limits. */
export async function verifyCloudinaryVideo(
  publicId: string,
  deliveryType: CloudinaryVideoDeliveryType = "authenticated",
): Promise<
  { ok: true; video: VerifiedCloudinaryVideo } | { ok: false; error: string }
> {
  const config = getCloudinaryConfig();
  if (!config) return { ok: false, error: "Cloudinary is not configured." };
  if (!isValidReelPublicId(publicId)) return { ok: false, error: "Invalid video identifier." };

  const auth = Buffer.from(`${config.apiKey}:${config.apiSecret}`).toString("base64");
  const encodedId = publicId.split("/").map(encodeURIComponent).join("/");
  const url = `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/resources/video/${deliveryType}/${encodedId}`;

  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Authorization: `Basic ${auth}` },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not verify video with Cloudinary.",
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      error:
        response.status === 404
          ? "Video was not found in Cloudinary. Please upload it again."
          : `Cloudinary verification failed (HTTP ${response.status}).`,
    };
  }

  const data = (await response.json()) as {
    public_id?: string;
    format?: string;
    bytes?: number;
    duration?: number;
    width?: number;
    height?: number;
  };
  const format = String(data.format ?? "").toLowerCase();
  if (format !== "mp4" && format !== "mov") {
    return { ok: false, error: `Unsupported video format "${format}". Upload MP4 or MOV.` };
  }
  const bytes = Number(data.bytes ?? 0);
  if (!Number.isFinite(bytes) || bytes <= 0 || bytes > REEL_VIDEO_LIMITS.maxBytes) {
    return { ok: false, error: "Video file size exceeds the 100 MB Cloudinary Free limit." };
  }

  return {
    ok: true,
    video: {
      publicId: data.public_id ?? publicId,
      format,
      bytes,
      durationSec:
        typeof data.duration === "number" && data.duration > 0
          ? Math.round(data.duration * 100) / 100
          : null,
      width: typeof data.width === "number" && data.width > 0 ? Math.round(data.width) : null,
      height: typeof data.height === "number" && data.height > 0 ? Math.round(data.height) : null,
    },
  };
}

/** Deletes a staging video immediately (e.g., on upload cancel or reel cancellation). */
export async function deleteCloudinaryReelVideo(
  publicId: string,
  deliveryType: CloudinaryVideoDeliveryType = "authenticated",
): Promise<{ ok: boolean; error?: string }> {
  const config = getCloudinaryConfig();
  if (!config) return { ok: false, error: "Cloudinary is not configured." };
  if (!isValidReelPublicId(publicId)) return { ok: false, error: "Invalid video identifier." };

  return destroyCloudinaryVideo({
    cloudName: config.cloudName,
    apiKey: config.apiKey,
    apiSecret: config.apiSecret,
    publicId,
    deliveryType,
  });
}
