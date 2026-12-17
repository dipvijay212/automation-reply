"use server";

import { updateTag } from "next/cache";
import { z } from "zod";

import { requireAdmin } from "@/lib/auth/dal";
import { CATALOG_TAG } from "@/services/catalog.service";
import * as service from "@/services/public-page.service";
import type { ActionResult } from "@/types/action";

export async function setPublicPageEnabledAction(
  enabled: boolean,
  confirmedPrograms: string[],
): Promise<ActionResult> {
  await requireAdmin();
  const confirmed = z.array(z.string()).safeParse(confirmedPrograms);
  const result = await service.setPublicPageEnabled(enabled === true, confirmed.data ?? []);
  if (result.ok) updateTag(CATALOG_TAG);
  return result;
}

export async function setClicksEnabledAction(
  enabled: boolean,
  confirmedPrograms: string[],
): Promise<ActionResult> {
  await requireAdmin();
  const confirmed = z.array(z.string()).safeParse(confirmedPrograms);
  const result = await service.setClicksEnabled(enabled === true, confirmed.data ?? []);
  if (result.ok) updateTag(CATALOG_TAG);
  return result;
}

export async function savePublicPageContactAction(contactEmail: string): Promise<ActionResult> {
  await requireAdmin();
  const result = await service.savePublicPageContact(contactEmail);
  if (result.ok) updateTag(CATALOG_TAG);
  return result;
}
