import { z } from "zod";

import { todayIst } from "@/lib/products/price-verification";

/**
 * Report periods as whole days in India time, kept in the URL. The database
 * turns them into UTC instants (private.ist_day_start).
 */

export const DATE_RANGES = ["today", "7d", "30d", "custom"] as const;
export type DateRangeName = (typeof DATE_RANGES)[number];

export const DATE_RANGE_LABELS: Record<DateRangeName, string> = {
  today: "Today",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  custom: "Custom range",
};

/** Longest custom range, both ends included. */
export const MAX_RANGE_DAYS = 366;

/** `from` and `to` are YYYY-MM-DD, both included. */
export type DateRange = { range: DateRangeName; from: string; to: string };

const first = (value: unknown) => (Array.isArray(value) ? value[0] : value);
const dateParam = z
  .preprocess(first, z.iso.date().optional())
  .catch(undefined)
  // Outside this the query would only be slow or fail.
  .transform((date) => (date && date >= "2000-01-01" && date <= "2100-01-01" ? date : undefined));

const rangeParamsSchema = z.object({
  range: z.preprocess(first, z.enum(DATE_RANGES).optional()).catch(undefined),
  from: dateParam,
  to: dateParam,
});

export function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** The period asked for in the URL. Anything unusable becomes the default one. */
export function parseDateRange(
  searchParams: unknown,
  fallback: "7d" | "30d" = "7d",
  today: string = todayIst(),
): DateRange {
  const params = rangeParamsSchema.parse(searchParams);
  if (params.range === "custom" && params.from && params.to) {
    const [start, end] = [params.from, params.to].sort() as [string, string];
    // Nothing has happened after today.
    const to = end > today ? today : end;
    const earliest = addDays(to, 1 - MAX_RANGE_DAYS);
    const from = start > to ? to : start < earliest ? earliest : start;
    return { range: "custom", from, to };
  }
  const range = params.range && params.range !== "custom" ? params.range : fallback;
  const days = { today: 1, "7d": 7, "30d": 30 }[range];
  return { range, from: addDays(today, 1 - days), to: today };
}

/** Query of a link to the same page. Empty values are left out. */
export function rangeHref(
  path: string,
  range: DateRange,
  extra: Record<string, string | number | undefined> = {},
): string {
  const search = new URLSearchParams({ range: range.range });
  if (range.range === "custom") {
    search.set("from", range.from);
    search.set("to", range.to);
  }
  for (const [key, value] of Object.entries(extra)) {
    if (value !== undefined && value !== "") search.set(key, String(value));
  }
  return `${path}?${search}`;
}
