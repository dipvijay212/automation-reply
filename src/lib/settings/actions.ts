"use server";

import { updateTag } from "next/cache";

import { requireAdmin } from "@/lib/auth/dal";
import { CATALOG_TAG } from "@/services/catalog.service";
import * as service from "@/services/settings.service";
import type { ActionResult } from "@/types/action";

export async function saveBrandSettingsAction(input: unknown): Promise<ActionResult> {
  await requireAdmin();
  const result = await service.saveBrandSettings(input);
  if (result.ok) updateTag(CATALOG_TAG);
  return result;
}

export async function saveCatalogSettingsAction(input: unknown): Promise<ActionResult> {
  await requireAdmin();
  return service.saveCatalogSettings(input);
}

export async function saveAutomationDefaultsAction(input: unknown): Promise<ActionResult> {
  await requireAdmin();
  return service.saveAutomationDefaults(input);
}

export async function saveWhatsappSettingsAction(input: unknown): Promise<ActionResult> {
  await requireAdmin();
  return service.saveWhatsappSettings(input);
}

export async function saveRetentionSettingsAction(input: unknown): Promise<ActionResult> {
  await requireAdmin();
  return service.saveRetentionSettings(input);
}

export async function purgeExpiredEventDataAction(): Promise<ActionResult<service.PurgeResult>> {
  await requireAdmin();
  return service.purgeExpiredEventData();
}

