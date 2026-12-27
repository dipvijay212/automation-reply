"use server";

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth/dal";
import { routes } from "@/lib/constants/routes";
import { reelIdSchema } from "@/lib/validations/studio";
import { callInstagramFunction } from "@/services/instagram.service";
import * as service from "@/services/studio.service";
import type { ActionResult } from "@/types/action";

const invalid: ActionResult<never> = { ok: false, error: "Invalid request." };

export async function startReelUploadAction(input: {
  title?: string;
  mimeType: string;
  sizeBytes: number;
  durationSec?: number;
  width?: number;
  height?: number;
}) {
  const admin = await requireAdmin();
  return service.createReelVideoUpload(input, admin.userId);
}

export async function completeReelUploadAction(input: { id: string }) {
  await requireAdmin();
  const parsed = reelIdSchema.safeParse(input);
  if (!parsed.success) return invalid;
  const result = await service.finalizeReelVideoUpload(parsed.data.id);
  if (result.ok) revalidatePath(routes.admin.studio);
  return result;
}

export async function cancelReelUploadAction(input: { id: string }) {
  await requireAdmin();
  const parsed = reelIdSchema.safeParse(input);
  if (!parsed.success) return invalid;
  const result = await service.cancelReelVideoUpload(parsed.data.id);
  if (result.ok) revalidatePath(routes.admin.studio);
  return result;
}

export async function saveScheduledReelAction(id: string, input: unknown) {
  await requireAdmin();
  if (!reelIdSchema.safeParse({ id }).success) return invalid;
  const result = await service.saveScheduledReel(id, input);
  if (result.ok) {
    revalidatePath(routes.admin.studio);
    revalidatePath(routes.admin.studioReel(id));
  }
  return result;
}

export async function cancelScheduledReelAction(id: string) {
  await requireAdmin();
  if (!reelIdSchema.safeParse({ id }).success) return invalid;
  const result = await service.cancelScheduledReel(id);
  if (result.ok) {
    revalidatePath(routes.admin.studio);
    revalidatePath(routes.admin.studioReel(id));
  }
  return result;
}

export async function publishReelNowAction(id: string): Promise<ActionResult<{ status: string }>> {
  await requireAdmin();
  if (!reelIdSchema.safeParse({ id }).success) return invalid;
  const result = await callInstagramFunction<{ status: string }>("publish-scheduled-reels", {
    action: "publish_now",
    scheduledReelId: id,
  });
  if (result.ok) {
    revalidatePath(routes.admin.studio);
    revalidatePath(routes.admin.studioReel(id));
    revalidatePath(routes.admin.reels);
  }
  return result;
}

export async function getPublishingQuotaAction(): Promise<
  ActionResult<{ quotaUsage: number; quotaTotal: number; quotaDurationSeconds: number }>
> {
  await requireAdmin();
  return callInstagramFunction("publish-scheduled-reels", { action: "quota" });
}

export async function setStudioEnabledAction(enabled: boolean): Promise<ActionResult> {
  await requireAdmin();
  const result = await service.setStudioEnabled(Boolean(enabled));
  if (result.ok) {
    revalidatePath(routes.admin.studio);
    revalidatePath(routes.admin.systemHealth);
  }
  return result;
}

export async function saveStudioSettingsAction(input: unknown) {
  await requireAdmin();
  const result = await service.saveStudioSettings(input);
  if (result.ok) {
    revalidatePath(routes.admin.studio);
    revalidatePath(routes.admin.systemHealth);
  }
  return result;
}

export async function autoScheduleDraftsAction(input: {
  reelIds?: string[];
  startDateIst?: string;
}) {
  await requireAdmin();
  const result = await service.autoScheduleDraftReels(input);
  if (result.ok) revalidatePath(routes.admin.studio);
  return result;
}

export async function rescheduleReelAction(id: string, scheduledForIst: string) {
  await requireAdmin();
  const result = await service.rescheduleReel({ id, scheduledForIst });
  if (result.ok) {
    revalidatePath(routes.admin.studio);
    revalidatePath(routes.admin.studioReel(id));
  }
  return result;
}

export async function confirmDeleteStagingVideoAction(id: string) {
  await requireAdmin();
  if (!reelIdSchema.safeParse({ id }).success) return invalid;
  const result = await service.confirmDeleteStagingVideo(id);
  if (result.ok) {
    revalidatePath(routes.admin.studio);
    revalidatePath(routes.admin.studioReel(id));
  }
  return result;
}

export async function retryReelAutomationAction(id: string) {
  await requireAdmin();
  if (!reelIdSchema.safeParse({ id }).success) return invalid;
  const result = await service.retryReelAutomation(id);
  if (result.ok) {
    revalidatePath(routes.admin.studio);
    revalidatePath(routes.admin.studioReel(id));
    revalidatePath(routes.admin.automations);
  }
  return result;
}
