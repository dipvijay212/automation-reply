"use client";

import {
  COMPRESSION_MAX_EDGE,
  COMPRESSION_QUALITY,
  COMPRESSION_SKIP_BELOW_BYTES,
  type ProductImageType,
} from "./config";
import { readImageInfo, type ImageInfo } from "./file-signature";

/**
 * Browser-only helpers for the image manager: inspecting a chosen file,
 * optional compression, and uploading with progress.
 */

/** Largest file accepted as *input*; compression may bring it under the upload limit. */
export const SOURCE_MAX_BYTES = 25 * 1024 * 1024;

/** Type and dimensions from the file's bytes. Null if it isn't a JPEG, PNG or WebP. */
export async function inspectImageFile(file: Blob): Promise<ImageInfo | null> {
  return readImageInfo(new Uint8Array(await file.arrayBuffer()));
}

export type PreparedImage = {
  blob: Blob;
  type: ProductImageType;
  width: number;
  height: number;
  /** True when the blob is a re-encoded copy rather than the original file. */
  compressed: boolean;
};

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number) {
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * Re-encodes the image as WebP (or JPEG/PNG where the browser can't encode
 * WebP, e.g. Safari), scaled so its longest edge is at most
 * COMPRESSION_MAX_EDGE. Also strips metadata such as GPS location. Returns
 * the original when that is already small or the copy wouldn't be smaller.
 */
export async function compressImage(file: File, info: ImageInfo): Promise<PreparedImage> {
  const original: PreparedImage = { blob: file, ...info, compressed: false };
  const longest = Math.max(info.width, info.height);
  if (file.size <= COMPRESSION_SKIP_BELOW_BYTES && longest <= COMPRESSION_MAX_EDGE) return original;

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return original; // the browser can't decode it; let the server decide
  }

  try {
    const scale = Math.min(1, COMPRESSION_MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) return original;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    // Browsers that can't encode a type silently return PNG, so check the result.
    let blob = await canvasToBlob(canvas, "image/webp", COMPRESSION_QUALITY);
    if (blob?.type !== "image/webp") {
      // JPEG has no transparency: only use it for JPEG sources.
      const fallback = info.type === "image/jpeg" ? "image/jpeg" : "image/png";
      blob = await canvasToBlob(canvas, fallback, COMPRESSION_QUALITY);
    }
    if (!blob) return original;

    const copy: PreparedImage = {
      blob,
      type: blob.type as ProductImageType,
      width: canvas.width,
      height: canvas.height,
      compressed: true,
    };
    const mustShrink = longest > COMPRESSION_MAX_EDGE;
    return blob.size < file.size || mustShrink ? copy : original;
  } finally {
    bitmap.close();
  }
}

export class UploadError extends Error {
  constructor(
    message: string,
    readonly aborted = false,
  ) {
    super(message);
  }
}

/**
 * POSTs a file directly to Cloudinary using the server-signed form fields.
 * Uses XMLHttpRequest because fetch() can't report upload progress.
 */
export function uploadToCloudinary(
  uploadUrl: string,
  fields: Record<string, string>,
  body: Blob,
  options: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", uploadUrl);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) options.onProgress?.(event.loaded / event.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        options.onProgress?.(1);
        resolve();
        return;
      }
      reject(new UploadError(describeCloudinaryError(xhr.status, xhr.responseText)));
    };
    xhr.onerror = () =>
      reject(
        new UploadError(
          navigator.onLine === false
            ? "You appear to be offline. Reconnect and try again."
            : "The upload failed because of a network error. Try again.",
        ),
      );
    xhr.ontimeout = () => reject(new UploadError("The upload timed out. Try again."));
    xhr.onabort = () => reject(new UploadError("Upload cancelled.", true));

    if (options.signal?.aborted) {
      reject(new UploadError("Upload cancelled.", true));
      return;
    }
    options.signal?.addEventListener("abort", () => xhr.abort(), { once: true });

    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) {
      form.append(key, value);
    }
    form.append("file", body);
    xhr.send(form);
  });
}

function describeCloudinaryError(status: number, body: string): string {
  if (status === 413 || /file size too large|maximum/i.test(body)) {
    return "The file is larger than Cloudinary allows.";
  }
  if (/image file format|unsupported|invalid image/i.test(body)) {
    return "Cloudinary rejected this file type.";
  }
  if (status === 401 || /invalid signature|stale request/i.test(body)) {
    return "The upload signature expired or is invalid. Try again.";
  }
  if (status === 400 && /already exists|overwrite/i.test(body)) {
    return "This upload was already completed. Refresh the page.";
  }
  if (status >= 500) return "Cloudinary is unavailable right now. Try again in a moment.";
  return `The upload was rejected (HTTP ${status}). Try again.`;
}
