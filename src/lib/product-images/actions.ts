"use server";

import { updateTag } from "next/cache";

import { requireAdmin } from "@/lib/auth/dal";
import { productIdSchema, productImageIdSchema } from "@/lib/validations/product-images";
import { CATALOG_TAG } from "@/services/catalog.service";
import * as service from "@/services/product-images.service";
import type { ActionResult } from "@/types/action";

/**
 * Server Actions for the admin image manager. Each one re-checks the admin
 * session (the DAL); the database checks again with RLS and storage policies.
 * File bytes never pass through these actions: the browser uploads straight
 * to Supabase Storage with the signed URL from `startProductImageUpload`.
 */

const invalid: ActionResult<never> = { ok: false, error: "Invalid request." };

export async function startProductImageUpload(input: {
  productId: string;
  mimeType: string;
  sizeBytes: number;
  rightsConfirmed: boolean;
}): Promise<ActionResult<service.ProductImageUploadTicket>> {
  await requireAdmin();
  return service.createProductImageUpload(input);
}

export async function completeProductImageUpload(input: {
  imageId: string;
}): Promise<ActionResult<service.AdminProductImage>> {
  await requireAdmin();
  const parsed = productImageIdSchema.safeParse(input);
  if (!parsed.success) return invalid;
  const result = await service.finalizeProductImageUpload(parsed.data.imageId);
  if (result.ok) updateTag(CATALOG_TAG);
  return result;
}

export async function cancelProductImageUpload(input: { imageId: string }): Promise<ActionResult> {
  await requireAdmin();
  const parsed = productImageIdSchema.safeParse(input);
  if (!parsed.success) return invalid;
  return service.cancelProductImageUpload(parsed.data.imageId);
}

export async function deleteProductImage(input: { productId: string }): Promise<ActionResult> {
  await requireAdmin();
  const parsed = productIdSchema.safeParse(input);
  if (!parsed.success) return invalid;
  const result = await service.removeProductImage(parsed.data.productId);
  if (result.ok) updateTag(CATALOG_TAG);
  return result;
}
