"use server";

import { z } from "zod";

import { requireAdmin } from "@/lib/auth/dal";
import { setMediaProduct } from "@/services/instagram-media.service";
import { callInstagramFunction } from "@/services/instagram.service";
import type { ActionResult } from "@/types/action";

/** Starts the sync. It continues in the Edge Function after this returns. */
export async function syncMediaAction(): Promise<ActionResult> {
  await requireAdmin();
  const result = await callInstagramFunction("sync-instagram-media", {});
  return result.ok ? { ok: true, data: undefined, message: "Sync started." } : result;
}

export async function setMediaProductAction(
  mediaId: string,
  productId: string | null,
): Promise<ActionResult> {
  await requireAdmin();
  if (!z.uuid().safeParse(mediaId).success) {
    return { ok: false, error: "This post no longer exists." };
  }
  if (productId !== null && !z.uuid().safeParse(productId).success) {
    return { ok: false, error: "Choose a product." };
  }
  return setMediaProduct(mediaId, productId);
}
