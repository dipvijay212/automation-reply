"use server";

import { updateTag } from "next/cache";
import { z } from "zod";

import type { AffiliateLinkFormValues } from "@/lib/validations/affiliate-links";
import { requireAdmin } from "@/lib/auth/dal";
import { CATALOG_TAG } from "@/services/catalog.service";
import * as service from "@/services/affiliate-links.service";
import type { ActionResult } from "@/types/action";

/** Each action re-checks the admin session and refreshes the public catalogue. */
async function run<T>(fn: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  const result = await fn();
  if (result.ok) updateTag(CATALOG_TAG);
  return result;
}

const missing: ActionResult<never> = { ok: false, error: "This affiliate link no longer exists." };

export async function createAffiliateLinkAction(input: AffiliateLinkFormValues) {
  await requireAdmin();
  return run(() => service.createAffiliateLink(input));
}

export async function updateAffiliateLinkAction(id: string, input: AffiliateLinkFormValues) {
  await requireAdmin();
  if (!z.uuid().safeParse(id).success) return missing;
  return run(() => service.updateAffiliateLink(id, input));
}

export async function setAffiliateLinkActiveAction(id: string, isActive: boolean) {
  await requireAdmin();
  if (!z.uuid().safeParse(id).success) return missing;
  return run(() => service.setAffiliateLinkActive(id, isActive === true));
}
