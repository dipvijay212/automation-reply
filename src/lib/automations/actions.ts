"use server";

import { z } from "zod";

import { requireAdmin } from "@/lib/auth/dal";
import type { AutomationFormState } from "@/lib/validations/automations";
import * as service from "@/services/automations.service";
import type { ActionResult } from "@/types/action";

const missing: ActionResult<never> = { ok: false, error: "This automation no longer exists." };
const isId = (id: unknown) => z.uuid().safeParse(id).success;

/** `id` is null for a new automation. */
export async function saveAutomationAction(id: string | null, input: AutomationFormState) {
  await requireAdmin();
  return id === null || isId(id) ? service.saveAutomation(id, input) : missing;
}

export async function setAutomationActiveAction(id: string, active: boolean) {
  await requireAdmin();
  return isId(id) ? service.setAutomationActive(id, active === true) : missing;
}

export async function duplicateAutomationAction(id: string) {
  await requireAdmin();
  return isId(id) ? service.duplicateAutomation(id) : missing;
}

export async function setAutomationArchivedAction(id: string, archived: boolean) {
  await requireAdmin();
  return isId(id) ? service.setAutomationArchived(id, archived === true) : missing;
}
