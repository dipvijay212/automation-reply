/**
 * Pure automatic bulk slot scheduler for DealKhoj Content Studio.
 * All date/slot arithmetic uses Asia/Kolkata (fixed UTC+05:30, no DST).
 */

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const SLOT_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function normalizeDailySlots(slots: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const raw of slots) {
    const trimmed = raw.trim();
    if (SLOT_REGEX.test(trimmed)) unique.add(trimmed);
  }
  return [...unique].sort();
}

/** Converts a Date (UTC instant) into `YYYY-MM-DD` in Asia/Kolkata. */
export function toIstDateKey(date: Date): string {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const d = String(ist.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Converts a `YYYY-MM-DD` + `HH:mm` in Asia/Kolkata to a UTC ISO string. */
export function istSlotToUtcIso(dateKey: string, slotHHmm: string): string {
  return new Date(`${dateKey}T${slotHHmm}:00+05:30`).toISOString();
}

/** Shifts a `YYYY-MM-DD` date key by `deltaDays` days. */
export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const d = new Date(`${dateKey}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

/** Generates the next `count` available IST slots without double-booking or exceeding daily cap. */
export function computeAutoScheduleSlots(input: {
  count: number;
  dailySlots: readonly string[];
  maxDailyReels: number;
  existingScheduledIso: readonly string[];
  startDateIst?: string;
  now?: Date;
  minLeadMinutes?: number;
}): string[] {
  if (input.count <= 0) return [];
  const slots = normalizeDailySlots(input.dailySlots);
  if (slots.length === 0) return [];

  const maxPerDay = Math.max(1, Math.min(25, Math.floor(input.maxDailyReels)));
  const now = input.now ?? new Date();
  const minInstantMs = now.getTime() + (input.minLeadMinutes ?? 2) * 60 * 1000;

  const occupiedInstants = new Set<number>();
  const dayCounts = new Map<string, number>();

  for (const iso of input.existingScheduledIso) {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) continue;
    // Bucket occupied slots to the nearest minute.
    occupiedInstants.add(Math.floor(dt.getTime() / 60_000));
    const key = toIstDateKey(dt);
    dayCounts.set(key, (dayCounts.get(key) ?? 0) + 1);
  }

  const todayKey = toIstDateKey(now);
  let dateKey =
    input.startDateIst && /^\d{4}-\d{2}-\d{2}$/.test(input.startDateIst) && input.startDateIst >= todayKey
      ? input.startDateIst
      : todayKey;

  const assigned: string[] = [];
  const maxDaysScan = Math.max(366, input.count * 2);

  for (let i = 0; i < maxDaysScan && assigned.length < input.count; i += 1) {
    let usedToday = dayCounts.get(dateKey) ?? 0;
    if (usedToday < maxPerDay) {
      for (const slot of slots) {
        if (usedToday >= maxPerDay || assigned.length >= input.count) break;
        const iso = istSlotToUtcIso(dateKey, slot);
        const ms = Date.parse(iso);
        const minuteBucket = Math.floor(ms / 60_000);
        if (ms < minInstantMs) continue;
        if (occupiedInstants.has(minuteBucket)) continue;

        assigned.push(iso);
        occupiedInstants.add(minuteBucket);
        usedToday += 1;
        dayCounts.set(dateKey, usedToday);
      }
    }
    dateKey = addDaysToDateKey(dateKey, 1);
  }

  return assigned;
}
