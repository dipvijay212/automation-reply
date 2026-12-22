"use client";

import { callAction } from "@/lib/utils/call-action";
import type { AdminProductImage } from "@/services/product-images.service";
import type { ActionResult } from "@/types/action";

import {
  cancelProductImageUpload,
  completeProductImageUpload,
  startProductImageUpload,
} from "./actions";
import { UploadError, uploadToCloudinary, type PreparedImage } from "./client";

export type ProductImageUploadResult =
  ActionResult<AdminProductImage> | { ok: false; error: string; aborted: true };

/**
 * The whole upload of one product image: reserve (signed Cloudinary fields) →
 * POST straight to Cloudinary with progress → server verification and attach. A
 * failed or cancelled transfer releases its reservation and any partial file.
 */
export async function uploadProductImage({
  productId,
  image,
  rightsConfirmed,
  onProgress,
  onVerifying,
  signal,
}: {
  productId: string;
  image: PreparedImage;
  rightsConfirmed: boolean;
  onProgress?: (fraction: number) => void;
  onVerifying?: () => void;
  signal?: AbortSignal;
}): Promise<ProductImageUploadResult> {
  const ticket = await callAction(() =>
    startProductImageUpload({
      productId,
      mimeType: image.type,
      sizeBytes: image.blob.size,
      rightsConfirmed,
    }),
  );
  if (!ticket.ok) return ticket;

  try {
    await uploadToCloudinary(ticket.data.uploadUrl, ticket.data.fields, image.blob, {
      onProgress,
      signal,
    });
  } catch (cause) {
    void callAction(() => cancelProductImageUpload({ imageId: ticket.data.imageId }));
    if (cause instanceof UploadError && cause.aborted) {
      return { ok: false, error: "Upload cancelled.", aborted: true };
    }
    return {
      ok: false,
      error: cause instanceof UploadError ? cause.message : "The upload failed. Try again.",
    };
  }

  onVerifying?.();
  return callAction(() => completeProductImageUpload({ imageId: ticket.data.imageId }));
}
