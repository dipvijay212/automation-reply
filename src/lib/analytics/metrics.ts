/**
 * Report numbers. Everything is counted in SQL; rates are divided here.
 *
 * "Accepted" means that Meta returned a message ID for a private reply. It is
 * not a delivery or read confirmation, and must not be labelled as one.
 */

export type Counts = {
  commentsReceived: number;
  commentsMatched: number;
  repliesAccepted: number;
  repliesFailed: number;
  repliesUncertain: number;
  productViews: number;
  productPageClicks: number;
  clicks: number;
};
export type CountKey = keyof Counts;

/** One hour (single-day reports) or one day. `null` values: still to come. */
export type SeriesPoint = { bucket: string; label: string } & Record<CountKey, number | null>;

export const COUNT_KEYS = [
  "commentsReceived",
  "commentsMatched",
  "repliesAccepted",
  "repliesFailed",
  "repliesUncertain",
  "productViews",
  "productPageClicks",
  "clicks",
] as const satisfies CountKey[];

export function sumPoints(points: SeriesPoint[]): Counts {
  return Object.fromEntries(
    COUNT_KEYS.map((key) => [key, points.reduce((sum, point) => sum + (point[key] ?? 0), 0)]),
  ) as Counts;
}

const ratio = (part: number, whole: number) => (whole > 0 ? part / whole : null);

/** Null where there is nothing to divide by: no rate is shown then. */
export function rates(counts: Counts) {
  const finished = counts.repliesAccepted + counts.repliesFailed + counts.repliesUncertain;
  return {
    finished,
    /** Received comments that matched an automation keyword. */
    match: ratio(counts.commentsMatched, counts.commentsReceived),
    /** Finished private replies that Meta accepted. */
    acceptance: ratio(counts.repliesAccepted, finished),
    failure: ratio(counts.repliesFailed, finished),
    clickThrough: clickThrough(counts),
  };
}

/**
 * Views of product pages that led to a shopping click on that same page. Those
 * are the only clicks with a known view. A view just before the period's start
 * can have its click inside, hence the cap.
 */
export function clickThrough(counts: Pick<Counts, "productViews" | "productPageClicks">) {
  const value = ratio(counts.productPageClicks, counts.productViews);
  return value === null ? null : Math.min(value, 1);
}
