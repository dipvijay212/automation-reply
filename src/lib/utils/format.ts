export { formatCurrency } from "../../../supabase/functions/_shared/automation/values.ts";

const DEFAULT_LOCALE = "en-IN";

export function formatNumber(value: number, locale: string = DEFAULT_LOCALE): string {
  return new Intl.NumberFormat(locale).format(value);
}

/** Compact form for dashboards: 1.2K, 3.4L (Indian locale uses lakh/crore). */
export function formatCompactNumber(value: number, locale: string = DEFAULT_LOCALE): string {
  return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(
    value,
  );
}

export function formatPercent(ratio: number, locale: string = DEFAULT_LOCALE): string {
  return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(
    ratio,
  );
}

/** Timestamps are stored in UTC and always shown, and reported on, in this zone. */
export const TIME_ZONE = "Asia/Kolkata";

export function formatDate(
  input: string | number | Date,
  options: Intl.DateTimeFormatOptions = { dateStyle: "medium" },
  locale: string = DEFAULT_LOCALE,
): string {
  return new Intl.DateTimeFormat(locale, { timeZone: TIME_ZONE, ...options }).format(
    new Date(input),
  );
}

export function formatDateTime(input: string | number | Date, locale: string = DEFAULT_LOCALE) {
  return formatDate(input, { dateStyle: "medium", timeStyle: "short" }, locale);
}

/** Safe percentage change; returns null when the previous value is zero. */
export function percentChange(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return (current - previous) / previous;
}
