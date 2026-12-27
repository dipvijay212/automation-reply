"use client";

import { REEL_VIDEO_LIMITS } from "@/lib/constants/domain";
import { UploadError, uploadToCloudinary } from "@/lib/product-images/client";
import { callAction } from "@/lib/utils/call-action";

import {
  cancelReelUploadAction,
  completeReelUploadAction,
  startReelUploadAction,
} from "./actions";

export type VideoMetadata = {
  mimeType: "video/mp4" | "video/quicktime";
  durationSec: number | null;
  width: number | null;
  height: number | null;
  warnings: string[];
};

/** Inspects a selected video in the browser (no server load, no Cloudinary credits). */
export async function inspectVideoFile(file: File): Promise<
  { ok: true; meta: VideoMetadata } | { ok: false; error: string }
> {
  const lower = file.name.toLowerCase();
  const mimeType: "video/mp4" | "video/quicktime" | null =
    file.type === "video/mp4" || lower.endsWith(".mp4")
      ? "video/mp4"
      : file.type === "video/quicktime" || lower.endsWith(".mov")
        ? "video/quicktime"
        : null;

  if (!mimeType) {
    return { ok: false, error: "Only MP4 and MOV video files are supported." };
  }
  if (file.size <= 0) {
    return { ok: false, error: "The selected file is empty." };
  }
  if (file.size > REEL_VIDEO_LIMITS.maxBytes) {
    return { ok: false, error: "File exceeds the 100 MB Cloudinary Free plan limit." };
  }

  const warnings: string[] = [];
  if (file.size > REEL_VIDEO_LIMITS.recommendedBytes) {
    warnings.push("Over 50 MB — consider compressing to H.264/AAC to conserve Cloudinary credits.");
  }

  let durationSec: number | null = null;
  let width: number | null = null;
  let height: number | null = null;

  const url = URL.createObjectURL(file);
  try {
    const meta = await new Promise<{ duration: number; width: number; height: number } | null>(
      (resolve) => {
        const video = document.createElement("video");
        video.preload = "metadata";
        video.muted = true;
        const timer = window.setTimeout(() => resolve(null), 5000);
        video.onloadedmetadata = () => {
          window.clearTimeout(timer);
          resolve({
            duration: Number.isFinite(video.duration) ? video.duration : 0,
            width: video.videoWidth || 0,
            height: video.videoHeight || 0,
          });
        };
        video.onerror = () => {
          window.clearTimeout(timer);
          resolve(null);
        };
        video.src = url;
      },
    );

    if (meta) {
      if (meta.duration > 0) {
        durationSec = Math.round(meta.duration * 100) / 100;
        if (durationSec < REEL_VIDEO_LIMITS.minDurationSec) {
          warnings.push(`Duration (${durationSec}s) is under Instagram's 3s Reel minimum.`);
        } else if (durationSec > REEL_VIDEO_LIMITS.maxDurationSec) {
          warnings.push(`Duration (${durationSec}s) exceeds standard 90s Reel limit.`);
        }
      }
      if (meta.width > 0 && meta.height > 0) {
        width = meta.width;
        height = meta.height;
        const ratio = width / height;
        const target = 9 / 16;
        if (Math.abs(ratio - target) > 0.08) {
          warnings.push(`Aspect ratio is ${width}×${height} (9:16 vertical recommended for Reels).`);
        }
      }
    }
  } finally {
    URL.revokeObjectURL(url);
  }

  return {
    ok: true,
    meta: { mimeType, durationSec, width, height, warnings },
  };
}

/** Direct browser upload flow: reserve row -> XHR to Cloudinary -> verify server-side. */
export async function uploadReelVideoToStudio(input: {
  file: File;
  meta: VideoMetadata;
  onProgress?: (fraction: number) => void;
  onVerifying?: () => void;
  signal?: AbortSignal;
}) {
  const defaultTitle = input.file.name
    .replace(/\.[^.]+$/, "")
    .replace(/[_-]+/g, " ")
    .trim()
    .slice(0, 120);

  const started = await callAction(() =>
    startReelUploadAction({
      title: defaultTitle || undefined,
      mimeType: input.meta.mimeType,
      sizeBytes: input.file.size,
      durationSec: input.meta.durationSec ?? undefined,
      width: input.meta.width ?? undefined,
      height: input.meta.height ?? undefined,
    }),
  );
  if (!started.ok) return started;

  try {
    await uploadToCloudinary(
      started.data.ticket.uploadUrl,
      started.data.ticket.fields,
      input.file,
      { onProgress: input.onProgress, signal: input.signal },
    );
  } catch (error) {
    void callAction(() => cancelReelUploadAction({ id: started.data.reelId }));
    return {
      ok: false as const,
      error:
        error instanceof UploadError
          ? error.message
          : "Upload to Cloudinary failed. Please try again.",
    };
  }

  input.onVerifying?.();
  return callAction(() => completeReelUploadAction({ id: started.data.reelId }));
}
