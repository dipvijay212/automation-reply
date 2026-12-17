import { describe, expect, it } from "vitest";

import { addDays, parseDateRange, rangeHref } from "@/lib/analytics/date-range";
import { clickThrough, rates, sumPoints, type SeriesPoint } from "@/lib/analytics/metrics";
import { parseCsv, parseEarningsCsv } from "@/lib/earnings/import";
import { todayIst } from "@/lib/products/price-verification";
import { formatDateTime } from "@/lib/utils/format";

const TODAY = "2026-12-17";
const parse = (params: Record<string, unknown>, fallback?: "7d" | "30d") =>
  parseDateRange(params, fallback, TODAY);

describe("date ranges", () => {
  it("include today", () => {
    expect(parse({ range: "today" })).toEqual({ range: "today", from: TODAY, to: TODAY });
    expect(parse({ range: "7d" })).toEqual({ range: "7d", from: "2026-12-11", to: TODAY });
    expect(parse({ range: "30d" })).toEqual({ range: "30d", from: "2026-11-18", to: TODAY });
  });

  it("use the calendar day in India", () => {
    expect(todayIst(new Date("2026-12-16T18:29:59Z"))).toBe("2026-12-16");
    expect(todayIst(new Date("2026-12-16T18:30:00Z"))).toBe("2026-12-17");
    expect(formatDateTime("2026-12-16T18:30:00Z")).toMatch(/17 Dec 2026.*12:00/);
  });

  it("accept a custom range in either order, up to today and 366 days", () => {
    const custom = (from: string, to: string) => parse({ range: "custom", from, to });
    expect(custom("2026-12-01", "2026-12-05")).toMatchObject({
      from: "2026-12-01",
      to: "2026-12-05",
    });
    expect(custom("2026-12-05", "2026-12-01")).toMatchObject({
      from: "2026-12-01",
      to: "2026-12-05",
    });
    expect(custom("2026-12-10", "2027-05-01")).toMatchObject({ from: "2026-12-10", to: TODAY });
    expect(custom("2027-01-01", "2027-05-01")).toMatchObject({ from: TODAY, to: TODAY });
    const long = custom("2010-01-01", TODAY);
    expect(addDays(long.from, 365)).toBe(TODAY);
  });

  it("fall back to the default for anything unusable", () => {
    const week = parse({});
    expect(week.range).toBe("7d");
    for (const params of [
      { range: "year" },
      { range: "custom" },
      { range: "custom", from: "2026-02-30", to: TODAY },
      { range: "custom", from: "'; drop", to: TODAY },
      { range: "custom", from: "0001-01-01", to: TODAY },
    ])
      expect(parse(params)).toEqual(week);
    expect(parse({}, "30d").range).toBe("30d");
  });

  it("round-trip through the URL", () => {
    const range = parse({ range: "custom", from: "2026-12-01", to: "2026-12-05" });
    const href = rangeHref("/admin/analytics", range, { sort: "clicks", page: undefined });
    expect(href).toBe("/admin/analytics?range=custom&from=2026-12-01&to=2026-12-05&sort=clicks");
    expect(parse(Object.fromEntries(new URL(href, "http://x").searchParams))).toEqual(range);
  });
});

describe("rates", () => {
  const zero = {
    commentsReceived: 0,
    commentsMatched: 0,
    repliesAccepted: 0,
    repliesFailed: 0,
    repliesUncertain: 0,
    productViews: 0,
    productPageClicks: 0,
    clicks: 0,
  };

  it("are missing without data, not 0%", () => {
    expect(rates(zero)).toEqual({
      finished: 0,
      match: null,
      acceptance: null,
      failure: null,
      clickThrough: null,
    });
    // Clicks on the product list have no view they belong to.
    expect(rates({ ...zero, clicks: 9 }).clickThrough).toBeNull();
  });

  it("count replies without a clear answer as neither accepted nor failed", () => {
    const result = rates({
      ...zero,
      commentsReceived: 40,
      commentsMatched: 10,
      repliesAccepted: 6,
      repliesFailed: 1,
      repliesUncertain: 1,
    });
    expect(result).toMatchObject({ match: 0.25, acceptance: 0.75, failure: 0.125 });
  });

  it("never show more clicks than views", () => {
    expect(clickThrough({ productViews: 4, productPageClicks: 1 })).toBe(0.25);
    expect(clickThrough({ productViews: 1, productPageClicks: 2 })).toBe(1);
  });

  it("skip the hours still to come", () => {
    const point = (n: number | null) =>
      ({
        bucket: "",
        label: "",
        ...Object.fromEntries(Object.keys(zero).map((k) => [k, n])),
      }) as SeriesPoint;
    expect(sumPoints([point(2), point(3), point(null)]).clicks).toBe(5);
  });
});

describe("commission import", () => {
  const HEADER = "date,program,status,amount,reference,note";
  const load = (...lines: string[]) => parseEarningsCsv([HEADER, ...lines].join("\n"));

  it("reads quotes, line breaks, a byte order mark and Windows line ends", () => {
    expect(parseCsv('\uFEFFa,"b, ""c""\nd"\r\n\r\n1,\n')).toEqual([
      ["a", 'b, "c"\nd'],
      ["1", ""],
    ]);
  });

  it("accepts labels, Indian dates and amounts", () => {
    expect(
      load(
        '05/12/2026,Amazon Associates,Confirmed,"₹1,23,456.50",A1,Order',
        "2026-12-06,earnkaro,paid,-20,B2,",
      ),
    ).toEqual({
      errors: [],
      rows: [
        {
          earned_on: "2026-12-05",
          affiliate_network: "amazon_associates",
          status: "confirmed",
          amount: 123456.5,
          reference: "A1",
          note: "Order",
        },
        {
          earned_on: "2026-12-06",
          affiliate_network: "earnkaro",
          status: "paid",
          amount: -20,
          reference: "B2",
          note: null,
        },
      ],
    });
  });

  it("takes columns in any order", () => {
    const { rows } = parseEarningsCsv(
      "Reference,Amount,Status,Program,Date\nX,5,pending,other,2026-12-01",
    );
    expect(rows).toMatchObject([{ reference: "X", amount: 5, earned_on: "2026-12-01" }]);
  });

  it("names every bad row and returns no rows", () => {
    const { rows, errors } = load(
      "2026-12-01,earnkaro,pending,10,A,",
      "31/02/2026,earnkaro,pending,10,B,",
      "2026-12-01,unknown,shipped,ten,C,",
      "2026-12-01,earnkaro,pending,10,,",
      "2026-12-01,earnkaro,pending,0,D,",
      "2026-12-01,earnkaro,confirmed,10,A,",
    );
    expect(rows).toEqual([]);
    expect(errors.map((error) => error.slice(0, 6))).toEqual([
      "Row 2:",
      "Row 3:",
      "Row 4:",
      "Row 5:",
      "Row 6:",
    ]);
    expect(errors[4]).toContain("Same reference as row 1");
  });

  it("refuses files without the columns or with too many rows", () => {
    expect(parseEarningsCsv("").errors).toHaveLength(1);
    expect(parseEarningsCsv("date,amount\n2026-12-01,5").errors[0]).toContain(
      "program, status, reference",
    );
    expect(
      load(...Array.from({ length: 1001 }, (_, i) => `2026-12-01,other,paid,1,R${i},`)).errors[0],
    ).toContain("at most 1000");
  });
});
