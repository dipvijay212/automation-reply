import "server-only";

import { TIME_ZONE } from "@/lib/utils/format";
import { SETTING_KEYS } from "@/lib/constants/domain";
import type { DateRange } from "@/lib/analytics/date-range";
import { rates, sumPoints, type SeriesPoint } from "@/lib/analytics/metrics";
import { createClient } from "@/lib/supabase/server";
import { TOP_LIST_PAGE_SIZE, type ProductSort } from "@/lib/validations/analytics";
import type { Paginated } from "@/types/common";

/** Dashboard and analytics numbers, read as the signed-in admin (RLS). */

export async function getAnalyticsSnapshot() {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("analytics_snapshot");
  if (error || !data[0]) throw new Error("Could not load the overview.", { cause: error });
  return data[0];
}

/** Totals are the sum of the series, so cards and charts always agree. */
export async function getAnalyticsReport({ from, to }: DateRange, now: Date = new Date()) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("analytics_series", { p_from: from, p_to: to });
  if (error) throw new Error("Could not load the report.", { cause: error });

  const format = new Intl.DateTimeFormat(
    "en-IN",
    from === to
      ? { timeZone: TIME_ZONE, hour: "numeric", hour12: true }
      : { timeZone: TIME_ZONE, day: "numeric", month: "short" },
  );
  const points = data.map((row): SeriesPoint => {
    const started = new Date(row.bucket) <= now;
    const value = (n: number) => (started ? Number(n) : null);
    return {
      bucket: row.bucket,
      label: format.format(new Date(row.bucket)),
      commentsReceived: value(row.comments_received),
      commentsMatched: value(row.comments_matched),
      repliesAccepted: value(row.replies_accepted),
      repliesFailed: value(row.replies_failed),
      repliesUncertain: value(row.replies_uncertain),
      productViews: value(row.product_views),
      productPageClicks: value(row.product_page_clicks),
      clicks: value(row.clicks),
    };
  });
  const totals = sumPoints(points);
  return { points, totals, rates: rates(totals) };
}
export type AnalyticsReport = Awaited<ReturnType<typeof getAnalyticsReport>>;

/** Past the last page there are no rows, hence no total: loads page 1 instead. */
async function loadPage<T extends { total_count: number }>(
  page: number,
  load: (offset: number) => Promise<T[]>,
): Promise<Paginated<T>> {
  let rows = await load((page - 1) * TOP_LIST_PAGE_SIZE);
  if (rows.length === 0 && page > 1) rows = await load(((page = 1) - 1) * TOP_LIST_PAGE_SIZE);
  const total = Number(rows[0]?.total_count ?? 0);
  return {
    items: rows,
    total,
    page,
    pageSize: TOP_LIST_PAGE_SIZE,
    pageCount: Math.max(1, Math.ceil(total / TOP_LIST_PAGE_SIZE)),
  };
}

export async function getTopReels({ from, to }: DateRange, page: number) {
  const supabase = await createClient();
  return loadPage(page, async (offset) => {
    const { data, error } = await supabase.rpc("analytics_top_reels", {
      p_from: from,
      p_to: to,
      p_limit: TOP_LIST_PAGE_SIZE,
      p_offset: offset,
    });
    if (error) throw new Error("Could not load the reels.", { cause: error });
    return data;
  });
}
export type TopReel = Awaited<ReturnType<typeof getTopReels>>["items"][number];

export async function getTopProducts({ from, to }: DateRange, sort: ProductSort, page: number) {
  const supabase = await createClient();
  return loadPage(page, async (offset) => {
    const { data, error } = await supabase.rpc("analytics_top_products", {
      p_from: from,
      p_to: to,
      p_sort: sort,
      p_limit: TOP_LIST_PAGE_SIZE,
      p_offset: offset,
    });
    if (error) throw new Error("Could not load the products.", { cause: error });
    return data;
  });
}
export type TopProduct = Awaited<ReturnType<typeof getTopProducts>>["items"][number];

/** Clicks are counted only while both are on. */
export async function isCountingClicks(): Promise<boolean> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("settings")
    .select("value")
    .in("key", [SETTING_KEYS.publicPageEnabled, SETTING_KEYS.clicksEnabled]);
  if (error) throw new Error("Could not load the click settings.", { cause: error });
  return data.length === 2 && data.every((row) => row.value === true);
}
