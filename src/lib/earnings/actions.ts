"use server";

import { requireAdmin } from "@/lib/auth/dal";
import type { EarningInput } from "@/lib/validations/earnings";
import * as service from "@/services/earnings.service";
import type { ActionResult } from "@/types/action";

export async function saveEarningAction(input: EarningInput, id?: string): Promise<ActionResult> {
  await requireAdmin();
  return service.saveEarning(input, id);
}

export async function deleteEarningAction(id: string): Promise<ActionResult> {
  await requireAdmin();
  return service.deleteEarning(id);
}

export async function importEarningsAction(csv: string): Promise<ActionResult> {
  await requireAdmin();
  return service.importEarnings(csv);
}
