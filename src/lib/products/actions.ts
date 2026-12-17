"use server";

import { updateTag } from "next/cache";

import { requireAdmin } from "@/lib/auth/dal";
import { productIdSchema, type ProductFormInput } from "@/lib/validations/products";
import { CATALOG_TAG } from "@/services/catalog.service";
import * as service from "@/services/products.service";
import type { ActionResult } from "@/types/action";

/**
 * Server Actions for product management. Each re-checks the admin session;
 * the database enforces the same rules again through RLS and constraints.
 * Every change can affect the public catalogue, so its cache is refreshed.
 */

const invalidId: ActionResult<never> = { ok: false, error: "This product no longer exists." };

async function run<T>(
  id: string | null,
  fn: (id: string) => Promise<ActionResult<T>>,
): Promise<ActionResult<T>> {
  await requireAdmin();
  const parsed = id === null ? null : productIdSchema.safeParse(id);
  if (parsed && !parsed.success) return invalidId;
  const result = await fn(parsed?.data ?? "");
  if (result.ok) updateTag(CATALOG_TAG);
  return result;
}

export async function createProductAction(input: ProductFormInput) {
  return run(null, () => service.createProduct(input));
}

export async function updateProductAction(id: string, input: ProductFormInput) {
  return run(id, (productId) => service.updateProduct(productId, input));
}

export async function duplicateProductAction(id: string) {
  return run(id, service.duplicateProduct);
}

export async function getArchiveImpactAction(id: string) {
  await requireAdmin();
  const parsed = productIdSchema.safeParse(id);
  if (!parsed.success) return invalidId;
  return service.getArchiveImpact(parsed.data);
}

export async function archiveProductAction(id: string, pauseAutomations: boolean) {
  return run(id, (productId) => service.archiveProduct(productId, pauseAutomations === true));
}

export async function restoreProductAction(id: string) {
  return run(id, service.restoreProduct);
}

export async function deleteProductAction(id: string) {
  return run(id, service.deleteProduct);
}
