import { describe, expect, it } from "vitest";

import {
  daysSinceVerified,
  toIstDate,
  verificationTimestamp,
} from "@/lib/products/price-verification";
import { discountPercent } from "@/lib/utils/pricing";

describe("discountPercent", () => {
  it("is shown only when both prices are valid and the price is below the MRP", () => {
    expect(discountPercent(499, 999)).toBe(50);
    expect(discountPercent(999, 999)).toBeNull();
    expect(discountPercent(1200, 999)).toBeNull();
    expect(discountPercent(0, 999)).toBeNull();
    expect(discountPercent(499, null)).toBeNull();
    expect(discountPercent(null, 999)).toBeNull();
    expect(discountPercent(499, 0)).toBeNull();
    expect(discountPercent(Number.NaN, 999)).toBeNull();
    expect(discountPercent(998.99, 999)).toBeNull(); // rounds to 0%
  });
});

describe("price verification dates (India time)", () => {
  const now = new Date("2026-12-17T20:00:00Z"); // 18 Dec, 01:30 IST

  it("uses the India calendar day", () => {
    expect(toIstDate(now)).toBe("2026-12-18");
  });

  it("keeps the stored time when the date is unchanged", () => {
    const previous = "2026-12-10T05:00:00.000Z";
    expect(verificationTimestamp("2026-12-10", previous, now)).toBe(previous);
  });

  it("uses now for today and noon IST for an earlier day", () => {
    expect(verificationTimestamp("2026-12-18", null, now)).toBe(now.toISOString());
    expect(verificationTimestamp("2026-12-15", null, now)).toBe("2026-12-15T06:30:00.000Z");
  });

  it("counts whole days since the check", () => {
    expect(daysSinceVerified("2026-12-15T06:30:00Z", now)).toBe(3);
    expect(daysSinceVerified(null, now)).toBeNull();
  });
});
