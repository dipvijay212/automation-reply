import { describe, expect, it } from "vitest";

import {
  linkUrlProblem,
  linkWarnings,
  matchesRetailer,
  trackingWarning,
  type LinkHealth,
} from "@/lib/affiliate-links/link-checks";
import { NO_LINK_FILTERS, hasLinkFilters, linkListHref } from "@/lib/affiliate-links/list-params";
import { todayIst } from "@/lib/products/price-verification";
import { affiliateLinkFormSchema, linkListParamsSchema } from "@/lib/validations/affiliate-links";

const ID = "6f1c1f0e-9a51-4f7b-8b3a-1e2d3c4b5a69";

describe("linkUrlProblem", () => {
  it.each([
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "file:///etc/passwd",
    "ftp://amazon.in/x",
    "http://www.amazon.in/dp/X",
    "//amazon.in/dp/X",
    "amazon.in/dp/X",
    "https://user:pass@amazon.in/dp/X",
    "https://amazon.in@evil.example/x",
    "https://@evil.example/x",
    "https:///amazon.in",
    "https://amazon.in\\@evil.example",
    "https://amazon.in/a b",
    "java\nscript:alert(1)",
    "https://localhost/x",
    "https://127.0.0.1/x",
    `https://amazon.in/${"a".repeat(2048)}`,
  ])("rejects %s", (url) => {
    expect(linkUrlProblem(url)).toEqual(expect.any(String));
  });

  it.each([
    "https://www.amazon.in/dp/B0TEST?tag=dealkhoj-21&linkCode=ll1",
    "https://ekaro.in/enkr20261217?x=1",
    "https://www.flipkart.com/p/itm?pid=A&affid=me&affExtParam1=a%2Bb",
  ])("accepts %s", (url) => {
    expect(linkUrlProblem(url)).toBeNull();
  });
});

describe("matchesRetailer", () => {
  it("compares whole host names", () => {
    expect(matchesRetailer("https://www.amazon.in/dp/X", "amazon")).toBe(true);
    expect(matchesRetailer("https://dl.flipkart.com/s/X", "flipkart")).toBe(true);
    expect(matchesRetailer("https://fktr.in/hutvDqp", "flipkart")).toBe(true);
    expect(matchesRetailer("https://fkrt.it/xyz", "flipkart")).toBe(true);
    expect(matchesRetailer("https://fkrt.co/xyz", "flipkart")).toBe(true);
    expect(matchesRetailer("https://fkrt.cc/xyz", "flipkart")).toBe(true);
    expect(matchesRetailer("https://notamazon.in/dp/X", "amazon")).toBe(false);
    expect(matchesRetailer("https://amazon.in.evil.example/dp/X", "amazon")).toBe(false);
    expect(matchesRetailer("https://www.flipkart.com/p/x", "amazon")).toBe(false);
    expect(matchesRetailer("https://fktr.in/hutvDqp", "amazon")).toBe(false);
  });
});

describe("warnings", () => {
  const now = new Date("2026-12-17T06:00:00Z");
  const healthy: LinkHealth = {
    affiliate_url: "https://www.amazon.in/dp/X?tag=me-21",
    affiliate_network: "amazon_associates",
    allowed_channels: ["public_page"],
    verification_status: "verified",
    display_price: 999,
    price_last_verified_at: "2026-12-16T06:00:00Z",
  };

  it("says nothing about a healthy link", () => {
    expect(linkWarnings(healthy, now)).toEqual([]);
  });

  it("warns about outdated and never-checked prices", () => {
    const old = { ...healthy, price_last_verified_at: "2026-10-01T06:00:00Z" };
    expect(linkWarnings(old, now)).toEqual([expect.stringMatching(/outdated.*\d+ days ago/)]);
    expect(linkWarnings({ ...healthy, price_last_verified_at: null }, now)).toEqual([
      expect.stringMatching(/never been checked/),
    ]);
    expect(
      linkWarnings({ ...healthy, display_price: null, price_last_verified_at: null }, now),
    ).toEqual([]);
  });

  it("warns about missing channels, checks and tracking", () => {
    expect(
      linkWarnings(
        {
          ...healthy,
          allowed_channels: [],
          verification_status: "unverified",
          affiliate_url: "https://www.amazon.in/dp/X",
        },
        now,
      ),
    ).toHaveLength(3);
    expect(trackingWarning({ ...healthy, affiliate_url: "https://www.amazon.in/dp/Y" })).toMatch(
      /tag=/,
    );
    expect(trackingWarning({ ...healthy, affiliate_url: "https://amzn.to/abc" })).toBeNull();
  });
});

describe("affiliateLinkFormSchema", () => {
  const valid = {
    productId: ID,
    retailer: "amazon",
    affiliateNetwork: "amazon_associates",
    originalUrl: "https://www.amazon.in/dp/X",
    affiliateUrl: "https://www.amazon.in/dp/X?tag=me-21",
    commissionRate: "",
    channels: [],
    confirmedChannels: [],
    isActive: true,
    verificationStatus: "unverified",
    lastVerifiedOn: "",
    notes: "",
  };
  const errors = (overrides: object) => {
    const parsed = affiliateLinkFormSchema.safeParse({ ...valid, ...overrides });
    return parsed.success ? [] : parsed.error.issues.map((issue) => issue.path[0]);
  };

  it("keeps the affiliate URL exactly as pasted", () => {
    const url = "https://WWW.Amazon.in/dp/X/?b=2&a=1&tag=Me-21&q=a+b%20c&empty=&tag=x#Frag";
    const parsed = affiliateLinkFormSchema.parse({ ...valid, affiliateUrl: `  ${url}\n` });
    expect(parsed.affiliateUrl).toBe(url);
  });

  it("treats an empty commission as unknown, not zero", () => {
    expect(affiliateLinkFormSchema.parse(valid).commissionRate).toBeUndefined();
    for (const rate of ["0", "4.35", "8.1", "100"]) {
      expect(affiliateLinkFormSchema.parse({ ...valid, commissionRate: rate }).commissionRate).toBe(
        Number(rate),
      );
    }
    for (const rate of ["-1", "101", "1.234", "abc"]) {
      expect(errors({ commissionRate: rate })).toEqual(["commissionRate"]);
    }
  });

  it("checks that the retailer, network and product link agree", () => {
    expect(errors({ retailer: "flipkart" })).toEqual(["originalUrl", "affiliateNetwork"]);
    expect(
      errors({
        retailer: "flipkart",
        affiliateNetwork: "earnkaro",
        originalUrl: "https://fktr.in/hutvDqp",
        affiliateUrl: "https://fktr.in/hutvDqp",
      }),
    ).toEqual([]);
    expect(
      errors({
        retailer: "flipkart",
        affiliateNetwork: "earnkaro",
        originalUrl: "https://ekaro.in/enkr123",
        affiliateUrl: "https://ekaro.in/enkr123",
      }),
    ).toEqual([]);
    expect(errors({ affiliateNetwork: "earnkaro" })).toEqual([]);
    expect(errors({ affiliateUrl: "javascript:alert(1)" })).toEqual(["affiliateUrl"]);
    expect(errors({ channels: ["email"] })).toEqual(["channels"]);
  });

  it("needs a check date that isn't in the future once a link is checked", () => {
    expect(errors({ verificationStatus: "verified" })).toEqual(["lastVerifiedOn"]);
    expect(errors({ verificationStatus: "broken", lastVerifiedOn: "2999-01-01" })).toEqual([
      "lastVerifiedOn",
    ]);
    expect(errors({ verificationStatus: "verified", lastVerifiedOn: todayIst() })).toEqual([]);
  });
});

describe("link list parameters", () => {
  it("ignores invalid values", () => {
    expect(
      linkListParamsSchema.parse({ product: "x", channel: "fax", sort: "drop", page: "-1" }),
    ).toMatchObject({ sort: "updated_desc", page: 1, product: undefined, channel: undefined });
  });

  it("round-trips filters and clears them", () => {
    const params = linkListParamsSchema.parse({ q: "a&b", retailer: "amazon", page: "2" });
    expect(linkListHref(params)).toBe("/admin/affiliate-links?q=a%26b&retailer=amazon&page=2");
    expect(hasLinkFilters(params)).toBe(true);
    expect(linkListHref(params, { ...NO_LINK_FILTERS, page: 1 })).toBe("/admin/affiliate-links");
  });
});
