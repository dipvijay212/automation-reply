"use server";

import { z } from "zod";

import { requireAdmin } from "@/lib/auth/dal";
import { REVIEW_OUTCOMES, type ReviewOutcome } from "@/lib/validations/messages";
import * as service from "@/services/messages.service";
import type { ActionResult } from "@/types/action";

export async function reviewMessageAction(
  id: string,
  outcome: ReviewOutcome,
): Promise<ActionResult> {
  await requireAdmin();
  if (!z.uuid().safeParse(id).success || !REVIEW_OUTCOMES.includes(outcome)) {
    return { ok: false, error: "This message no longer exists." };
  }
  return service.reviewMessage(id, outcome);
}

export async function retryFailedMessageAction(id: string): Promise<ActionResult> {
  await requireAdmin();
  if (!z.uuid().safeParse(id).success) {
    return { ok: false, error: "This message no longer exists." };
  }
  return service.retryFailedMessage(id);
}

export async function setAutomationsSwitchAction(on: boolean): Promise<ActionResult> {
  await requireAdmin();
  return service.setAutomationsSwitch(on === true);
}
