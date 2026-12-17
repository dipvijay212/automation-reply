import "server-only";

import { z } from "zod";

import type { DateRange } from "@/lib/analytics/date-range";
import { parseEarningsCsv } from "@/lib/earnings/import";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validations/common";
import {
  EARNINGS_PAGE_SIZE,
  MAX_IMPORT_SIZE,
  earningSchema,
  type EarningsParams,
} from "@/lib/validations/earnings";
import type { ActionResult } from "@/types/action";
import type { Paginated } from "@/types/common";
import type { AffiliateEarning, EarningStatus } from "@/types/domain";

/**
 * Commissions that the admin copied from the programs' own reports. The app
 * never calculates one, and has no access to any program's reporting API.
 */

const fail = (error: string, fieldErrors?: Record<string, string[]>): ActionResult<never> => ({
  ok: false,
  error,
  fieldErrors,
});

export async function listEarnings(
  { from, to }: DateRange,
  { status, network, page }: EarningsParams,
): Promise<Paginated<AffiliateEarning>> {
  const supabase = await createClient();
  const start = (page - 1) * EARNINGS_PAGE_SIZE;
  let query = supabase
    .from("affiliate_earnings")
    .select("*", { count: "exact" })
    .gte("earned_on", from)
    .lte("earned_on", to);
  if (status) query = query.eq("status", status);
  if (network) query = query.eq("affiliate_network", network);
  const { data, error, count } = await query
    .order("earned_on", { ascending: false })
    .order("created_at", { ascending: false })
    .order("id")
    .range(start, start + EARNINGS_PAGE_SIZE - 1);

  // PGRST103: past the last page, e.g. after deleting its only entry.
  if (page > 1 && (error?.code === "PGRST103" || data?.length === 0)) {
    return listEarnings({ from, to } as DateRange, { status, network, page: 1 });
  }
  if (error) throw new Error("Could not load the commissions.", { cause: error });
  const total = count ?? 0;
  return {
    items: data,
    total,
    page,
    pageSize: EARNINGS_PAGE_SIZE,
    pageCount: Math.max(1, Math.ceil(total / EARNINGS_PAGE_SIZE)),
  };
}

export type EarningTotals = Partial<Record<EarningStatus, { amount: number; entries: number }>>;

/** Statuses without entries are missing. They are never added up. */
export async function getEarningTotals(
  { from, to }: DateRange,
  network: string | undefined,
): Promise<EarningTotals> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("earnings_totals", {
    p_from: from,
    p_to: to,
    p_network: network,
  });
  if (error) throw new Error("Could not load the commission totals.", { cause: error });
  return Object.fromEntries(
    data.map((row) => [row.status, { amount: Number(row.amount), entries: Number(row.entries) }]),
  );
}

/** Adds an entry, or changes the one with `id`. */
export async function saveEarning(input: unknown, id?: string): Promise<ActionResult> {
  const parsed = earningSchema.safeParse(input);
  if (!parsed.success) {
    return fail("Check the marked fields.", z.flattenError(parsed.error).fieldErrors);
  }
  if (id !== undefined && !uuidSchema.safeParse(id).success) return fail("Entry not found.");

  const supabase = await createClient();
  const table = supabase.from("affiliate_earnings");
  const { data, error } = await (
    id === undefined ? table.insert(parsed.data) : table.update(parsed.data).eq("id", id)
  ).select("id");
  if (error?.code === "23505") {
    return fail("Check the marked fields.", {
      reference: ["This program already has an entry with this reference"],
    });
  }
  // An imported entry must keep its reference: later imports find it by that.
  if (error?.code === "23514" && !parsed.data.reference) {
    return fail("Check the marked fields.", { reference: ["Imported entries need a reference"] });
  }
  if (error) {
    console.error("[earnings] save", error.message);
    return fail("Could not save the entry. Try again.");
  }
  if (data.length === 0) return fail("Entry not found. It may have been deleted.");
  return { ok: true, data: undefined, message: id ? "Entry saved." : "Entry added." };
}

export async function deleteEarning(id: string): Promise<ActionResult> {
  if (!uuidSchema.safeParse(id).success) return fail("Entry not found.");
  const supabase = await createClient();
  const { error } = await supabase.from("affiliate_earnings").delete().eq("id", id);
  if (error) {
    console.error("[earnings] delete", error.message);
    return fail("Could not delete the entry. Try again.");
  }
  return { ok: true, data: undefined, message: "Entry deleted." };
}

/** Imports the whole file or nothing. */
export async function importEarnings(csv: unknown): Promise<ActionResult> {
  if (typeof csv !== "string" || csv.length > MAX_IMPORT_SIZE) {
    return fail("The file is too large.");
  }
  const { rows, errors } = parseEarningsCsv(csv);
  if (errors.length > 0) return fail(errors[0]!);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("import_earnings", { p_rows: rows });
  if (error || !data[0]) {
    console.error("[earnings] import", error?.message);
    return fail("Could not import the file. Nothing was saved.");
  }
  const { added, updated } = data[0];
  return { ok: true, data: undefined, message: `Added ${added}, updated ${updated}.` };
}
