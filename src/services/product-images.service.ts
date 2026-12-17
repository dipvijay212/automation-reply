import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  PRODUCT_IMAGES_BUCKET,
  PRODUCT_IMAGE_MAX_DIMENSION,
  PRODUCT_IMAGE_MAX_PIXELS,
  PRODUCT_IMAGE_MIN_DIMENSION,
  formatBytes,
  getProductImageMaxBytes,
} from "@/lib/product-images/config";
import { readImageInfo } from "@/lib/product-images/file-signature";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { createProductImageUploadSchema } from "@/lib/validations/product-images";
import type { ActionResult } from "@/types/action";
import type { Database } from "@/types/database";
import type { ProductImage } from "@/types/domain";

/**
 * Product image lifecycle. Every function that acts for the admin uses the
 * admin's own Supabase client, so table RLS and the storage policies apply.
 * The service role is used only to mark a verified upload `ready` and by the
 * orphan cleanup job.
 *
 *   1. createProductImageUpload   pending row + signed upload URL (2 h)
 *   2. (browser)                  PUTs the file straight to Storage
 *   3. finalizeProductImageUpload checks the stored bytes, marks the row
 *                                 ready, makes it the product's image and
 *                                 deletes the image it replaced
 *   on failure                    cancelProductImageUpload / the cleanup job
 */

type Client = SupabaseClient<Database>;

const SIGNED_PREVIEW_SECONDS = 60 * 60;
/** Unfinished uploads allowed per product at once (stops runaway retries). */
const MAX_PENDING_PER_PRODUCT = 5;

export type AdminProductImage = {
  id: string;
  storagePath: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  createdAt: string;
  /** Short-lived signed URL: the bucket is private. */
  previewUrl: string | null;
};

export type ProductImageUploadTicket = {
  imageId: string;
  productId: string;
  signedUrl: string;
};

const fail = (error: string): ActionResult<never> => ({ ok: false, error });

function log(event: string, detail: unknown) {
  console.error(`[product-images] ${event}`, detail instanceof Error ? detail.message : detail);
}

async function toAdminImage(supabase: Client, row: ProductImage): Promise<AdminProductImage> {
  const { data } = await supabase.storage
    .from(PRODUCT_IMAGES_BUCKET)
    .createSignedUrl(row.storage_path, SIGNED_PREVIEW_SECONDS);
  return {
    id: row.id,
    storagePath: row.storage_path,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes ?? 0,
    width: row.width ?? 0,
    height: row.height ?? 0,
    createdAt: row.created_at,
    previewUrl: data?.signedUrl ?? null,
  };
}

/**
 * Deletes an image row, then its file. Row first: if the file delete then
 * fails, the file has no row and the cleanup job removes it. Both steps are
 * refused by the database while a product still uses the image.
 */
async function deleteImage(supabase: Client, image: Pick<ProductImage, "id" | "storage_path">) {
  const row = await supabase.from("product_images").delete().eq("id", image.id).select("id");
  if (row.error) {
    log("row delete failed", row.error);
    return false;
  }
  const file = await supabase.storage.from(PRODUCT_IMAGES_BUCKET).remove([image.storage_path]);
  if (file.error) log("file delete failed (cleanup job will retry)", file.error);
  return true;
}

/** Signed preview of an image (null if the row is gone). For admin pages only. */
export async function loadAdminProductImage(
  supabase: Client,
  imageId: string,
): Promise<AdminProductImage | null> {
  const { data, error } = await supabase
    .from("product_images")
    .select("*")
    .eq("id", imageId)
    .maybeSingle();
  if (error) throw new Error("Could not load the product image.", { cause: error });
  return data ? toAdminImage(supabase, data) : null;
}

// -----------------------------------------------------------------------------
// 1. Reserve an upload
// -----------------------------------------------------------------------------
export async function createProductImageUpload(
  input: unknown,
): Promise<ActionResult<ProductImageUploadTicket>> {
  const parsed = createProductImageUploadSchema.safeParse(input);
  if (!parsed.success) {
    return fail(parsed.error.issues[0]?.message ?? "Invalid upload request.");
  }
  const { productId, mimeType } = parsed.data;
  const supabase = await createClient();

  const product = await supabase.from("products").select("id").eq("id", productId).maybeSingle();
  if (product.error) return fail("Could not load the product. Try again.");
  if (!product.data) return fail("This product no longer exists.");

  const pending = await supabase
    .from("product_images")
    .select("id", { count: "exact", head: true })
    .eq("product_id", productId)
    .eq("status", "pending")
    .gte("created_at", new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString());
  if ((pending.count ?? 0) >= MAX_PENDING_PER_PRODUCT) {
    return fail("Too many unfinished uploads for this product. Wait a few minutes and try again.");
  }

  const reserved = await supabase
    .from("product_images")
    .insert({ product_id: productId, mime_type: mimeType, rights_confirmed: true })
    .select("id, storage_path")
    .single();
  if (reserved.error) {
    log("reserve failed", reserved.error);
    return fail("Could not start the upload. Try again.");
  }

  // Authorised by the storage INSERT policy (admin + pending row) right now.
  const signed = await supabase.storage
    .from(PRODUCT_IMAGES_BUCKET)
    .createSignedUploadUrl(reserved.data.storage_path);
  if (signed.error) {
    log("signed upload URL failed", signed.error);
    await supabase.from("product_images").delete().eq("id", reserved.data.id);
    return fail("Could not start the upload. Try again.");
  }

  return {
    ok: true,
    data: { imageId: reserved.data.id, productId, signedUrl: signed.data.signedUrl },
  };
}

// -----------------------------------------------------------------------------
// 2. Verify and attach
// -----------------------------------------------------------------------------
function verifyBytes(bytes: Uint8Array, declaredType: string): string | null {
  const maxBytes = getProductImageMaxBytes();
  if (bytes.byteLength === 0) return "The uploaded file is empty.";
  if (bytes.byteLength > maxBytes) return `Images can be at most ${formatBytes(maxBytes)}.`;

  const info = readImageInfo(bytes);
  if (!info) return "This file is not a valid JPG, PNG or WebP image.";
  if (info.type !== declaredType) return "The file's contents don't match its type.";
  if (info.width < PRODUCT_IMAGE_MIN_DIMENSION || info.height < PRODUCT_IMAGE_MIN_DIMENSION) {
    return `Images must be at least ${PRODUCT_IMAGE_MIN_DIMENSION}×${PRODUCT_IMAGE_MIN_DIMENSION} pixels.`;
  }
  if (
    info.width > PRODUCT_IMAGE_MAX_DIMENSION ||
    info.height > PRODUCT_IMAGE_MAX_DIMENSION ||
    info.width * info.height > PRODUCT_IMAGE_MAX_PIXELS
  ) {
    return `Images can be at most ${PRODUCT_IMAGE_MAX_DIMENSION} pixels wide or tall.`;
  }
  return null;
}

export async function finalizeProductImageUpload(
  imageId: string,
): Promise<ActionResult<AdminProductImage>> {
  const supabase = await createClient();
  const { data: found, error } = await supabase
    .from("product_images")
    .select("*")
    .eq("id", imageId)
    .maybeSingle();
  if (error) return fail("Could not check the upload. Try again.");
  if (!found) return fail("This upload has expired. Choose the image again.");
  let image = found;

  if (image.status === "pending") {
    const download = await supabase.storage
      .from(PRODUCT_IMAGES_BUCKET)
      .download(image.storage_path);
    if (download.error || !download.data) {
      log("download for verification failed", download.error);
      await deleteImage(supabase, image);
      return fail("The upload didn't complete. Try again.");
    }

    const bytes = new Uint8Array(await download.data.arrayBuffer());
    const problem = verifyBytes(bytes, image.mime_type);
    if (problem) {
      await deleteImage(supabase, image);
      return fail(problem);
    }
    const info = readImageInfo(bytes)!;

    // Only the service role may mark an upload ready: the admin's own client
    // can't skip this verification.
    const ready = await createAdminClient()
      .from("product_images")
      .update({
        status: "ready",
        size_bytes: bytes.byteLength,
        width: info.width,
        height: info.height,
      })
      .eq("id", image.id)
      .eq("status", "pending")
      .select("*")
      .single();
    if (ready.error) {
      log("mark ready failed", ready.error);
      return fail("Could not save the image. Try again.");
    }
    image = ready.data;
  }

  const product = await supabase
    .from("products")
    .select("image_id")
    .eq("id", image.product_id)
    .maybeSingle();
  if (product.error || !product.data) {
    return fail(
      product.error ? "Could not save the image. Try again." : "This product no longer exists.",
    );
  }
  const previousId = product.data.image_id;

  if (previousId !== image.id) {
    const attach = await supabase
      .from("products")
      .update({ image_id: image.id })
      .eq("id", image.product_id);
    if (attach.error) {
      // The verified image stays unattached; the cleanup job removes it later.
      log("attach failed", attach.error);
      return fail("Could not save the image. Try again.");
    }

    if (previousId) {
      const { data: previous } = await supabase
        .from("product_images")
        .select("id, storage_path")
        .eq("id", previousId)
        .maybeSingle();
      if (previous) await deleteImage(supabase, previous);
    }
  }

  return { ok: true, data: await toAdminImage(supabase, image), message: "Image saved." };
}

// -----------------------------------------------------------------------------
// Cancel a failed or aborted upload
// -----------------------------------------------------------------------------
export async function cancelProductImageUpload(imageId: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: image } = await supabase
    .from("product_images")
    .select("id, storage_path, status")
    .eq("id", imageId)
    .maybeSingle();
  // Only unfinished uploads can be cancelled; ready images go through remove.
  if (image?.status === "pending") await deleteImage(supabase, image);
  return { ok: true, data: undefined };
}

// -----------------------------------------------------------------------------
// Remove the product's image
// -----------------------------------------------------------------------------
export async function removeProductImage(productId: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: product, error } = await supabase
    .from("products")
    .select("image_id")
    .eq("id", productId)
    .maybeSingle();
  if (error) return fail("Could not load the product. Try again.");
  if (!product) return fail("This product no longer exists.");
  if (!product.image_id) return { ok: true, data: undefined, message: "No image to remove." };

  const { data: image } = await supabase
    .from("product_images")
    .select("id, storage_path")
    .eq("id", product.image_id)
    .single();

  const detach = await supabase.from("products").update({ image_id: null }).eq("id", productId);
  if (detach.error) return fail("Could not remove the image. Try again.");

  if (image) await deleteImage(supabase, image);
  return { ok: true, data: undefined, message: "Image removed." };
}

// -----------------------------------------------------------------------------
// Orphan cleanup (scheduled job, service role)
// -----------------------------------------------------------------------------
export type ProductImageCleanupResult = {
  found: number;
  rowsDeleted: number;
  filesDeleted: number;
  failures: number;
};

/**
 * Removes leftovers of failed or abandoned uploads older than `graceHours`:
 * expired pending rows, verified images no product uses, and files with no
 * row. Rows are deleted one by one so that the foreign key still protects an
 * image a product started using in the meantime; its file is then kept.
 */
export async function cleanupOrphanedProductImages(
  options: { graceHours?: number; limit?: number } = {},
): Promise<ProductImageCleanupResult> {
  const graceHours = Math.max(options.graceHours ?? 24, 3); // > signed upload URL lifetime (2 h)
  const admin = createAdminClient();

  const { data, error } = await admin.rpc("find_orphaned_product_images", {
    p_grace: `${graceHours} hours`,
    p_limit: options.limit ?? 500,
  });
  if (error) throw new Error("Could not list orphaned product images.", { cause: error });

  const result: ProductImageCleanupResult = {
    found: data.length,
    rowsDeleted: 0,
    filesDeleted: 0,
    failures: 0,
  };
  const paths: string[] = [];

  for (const orphan of data) {
    if (orphan.image_id) {
      const row = await admin.from("product_images").delete().eq("id", orphan.image_id);
      if (row.error) {
        result.failures += 1;
        continue;
      }
      result.rowsDeleted += 1;
    }
    paths.push(orphan.storage_path);
  }

  for (let i = 0; i < paths.length; i += 100) {
    const removed = await admin.storage.from(PRODUCT_IMAGES_BUCKET).remove(paths.slice(i, i + 100));
    if (removed.error) {
      log("cleanup file delete failed", removed.error);
      result.failures += 1;
    } else {
      result.filesDeleted += removed.data.length;
    }
  }

  return result;
}
