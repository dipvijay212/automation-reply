/**
 * Prices are typed in by the admin from the retailer's site. They are never
 * live: every price carries the date the admin last checked it, stored in
 * `products.price_last_verified_at`. Dates are calendar days in India time.
 */

const TIME_ZONE = "Asia/Kolkata";

/** YYYY-MM-DD of an instant in India time. */
export function toIstDate(input: string | number | Date): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(input));
}

export function todayIst(now: Date = new Date()): string {
  return toIstDate(now);
}

/**
 * Timestamp to store for a verification date chosen in the form:
 * - unchanged date: keep the stored timestamp;
 * - today: now (the admin has just checked);
 * - an earlier day: noon India time that day.
 */
export function verificationTimestamp(
  date: string,
  previous: string | null,
  now: Date = new Date(),
): string {
  if (previous && toIstDate(previous) === date) return previous;
  if (date === todayIst(now)) return now.toISOString();
  return new Date(`${date}T12:00:00+05:30`).toISOString();
}

/** Whole days since the price was verified, or null if never. */
export function daysSinceVerified(
  verifiedAt: string | null,
  now: Date = new Date(),
): number | null {
  if (!verifiedAt) return null;
  const today = Date.parse(`${todayIst(now)}T00:00:00Z`);
  const day = Date.parse(`${toIstDate(verifiedAt)}T00:00:00Z`);
  return Math.max(0, Math.round((today - day) / 86_400_000));
}

/** Prices checked more than this many days ago are flagged as stale. */
export const PRICE_STALE_AFTER_DAYS = 7;
