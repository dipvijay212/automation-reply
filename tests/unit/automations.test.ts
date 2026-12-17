import { describe, expect, it } from "vitest";

import {
  checkAutomation,
  type AutomationContext,
  type AutomationDraft,
} from "@/lib/automations/checks";
import { automationListHref, newAutomation } from "@/lib/automations/form-state";
import {
  DEFAULT_PRIVATE_REPLY,
  DEFAULT_PUBLIC_REPLY,
  renderTemplate,
  templateProblem,
} from "@/lib/automations/template";
import { matchesKeywords, uniqueKeywords } from "@/lib/utils/keywords";
import { automationFormSchema, automationListParamsSchema } from "@/lib/validations/automations";

const NOW = new Date("2026-12-17T10:00:00Z");
const draft: AutomationDraft = {
  keywords: ["link"],
  matchMode: "contains_word",
  publicReply: null,
  privateReply: DEFAULT_PRIVATE_REPLY,
};
const context: AutomationContext = {
  reel: {
    id: "r1",
    caption: "Deal",
    permalink: null,
    published_at: null,
    product_id: null,
    missing_since: null,
    is_comment_enabled: true,
  },
  product: {
    id: "p1",
    name: "Earbuds",
    product_code: "DK-0001",
    display_price: 1499,
    currency: "INR",
    price_last_verified_at: "2026-12-16T10:00:00Z",
    is_active: true,
    archived_at: null,
  },
  link: {
    id: "l1",
    product_id: "p1",
    retailer: "amazon",
    affiliate_url: "https://amzn.to/x",
    allowed_channels: ["instagram_dm"],
    is_active: true,
    verification_status: "verified",
  },
  others: [],
};
const check = (d: Partial<AutomationDraft> = {}, c: Partial<AutomationContext> = {}) =>
  checkAutomation({ ...draft, ...d }, { ...context, ...c }, NOW);
const errors = (...args: Parameters<typeof check>) => check(...args).errors.map((e) => e.field);

describe("keyword matching", () => {
  it("ignores case, spaces and punctuation", () => {
    for (const comment of ["LINK", " link!! ", "Link?", "#link", "send   LINK, please", "link🔥"]) {
      expect(matchesKeywords(comment, ["link"], "contains")).toBe(true);
    }
    expect(uniqueKeywords(["LINK", " link! ", "Price", "", "?!"])).toEqual(["link", "price"]);
  });

  it("treats the three modes differently", () => {
    const modes = (comment: string) =>
      (["exact", "contains_word", "contains"] as const).map((mode) =>
        matchesKeywords(comment, ["link"], mode),
      );
    expect(modes("Link!")).toEqual([true, true, true]);
    expect(modes("link please")).toEqual([false, true, true]);
    expect(modes("links")).toEqual([false, false, true]);
    expect(modes("lin k")).toEqual([false, false, false]);
  });

  it("matches phrases and other scripts by whole words", () => {
    expect(matchesKeywords("the best-price, please", ["best price"], "contains_word")).toBe(true);
    expect(matchesKeywords("लिंक भेजो।", ["भेजो"], "contains_word")).toBe(true);
    expect(matchesKeywords("", ["link"], "contains")).toBe(false);
  });
});

describe("templates", () => {
  it("fills in variables once, so a product name can't inject another", () => {
    const text = renderTemplate("{{product_name}} {{ PRICE }} {{retailer}}", {
      product_name: "{{affiliate_url}} $& $1",
      price: "₹1",
      affiliate_url: "https://x.test",
    });
    expect(text).toBe("{{affiliate_url}} $& $1 ₹1 {{retailer}}");
  });

  it("refuses unknown and broken variables", () => {
    expect(templateProblem(DEFAULT_PRIVATE_REPLY)).toBeNull();
    expect(templateProblem("{{link}}")).toMatch(/link/);
    expect(templateProblem("{{constructor}}")).toMatch(/constructor/);
    for (const broken of ["{{price}", "{{ price", "{{}}", "{{first name}}", "price}}"]) {
      expect(templateProblem(broken)).toMatch(/incorrectly/);
    }
  });
});

describe("activation checks", () => {
  it("accepts a complete automation, with the default messages", () => {
    expect(check()).toEqual({ errors: [], warnings: [] });
    expect(errors({ publicReply: DEFAULT_PUBLIC_REPLY })).toEqual([]);
  });

  it("needs a link that may be sent by DM and belongs to the product", () => {
    for (const change of [
      { allowed_channels: ["public_page"] },
      { is_active: false },
      { verification_status: "broken" },
      { product_id: "p2" },
    ]) {
      expect(errors({}, { link: { ...context.link!, ...change } })).toEqual(["affiliateLinkId"]);
    }
  });

  it("needs a usable reel and product", () => {
    expect(errors({}, { reel: { ...context.reel!, missing_since: "2026-12-01" } })).toEqual([
      "reelId",
    ]);
    expect(errors({}, { product: { ...context.product!, archived_at: "2026-12-01" } })).toEqual([
      "productId",
    ]);
    expect(errors({}, { product: { ...context.product!, display_price: null } })).toEqual([
      "privateReplyTemplate",
    ]);
  });

  it("finds conflicts on the same reel only", () => {
    const other = {
      id: "a2",
      name: "Other",
      reel_id: "r1",
      trigger_keywords: ["link"],
      match_mode: "exact",
    };
    const conflict = check({ keywords: ["link", "buy"] }, { others: [other] });
    expect(conflict.errors).toEqual([
      { field: "keywords", message: "“Other” is active on this reel and also reacts to LINK" },
    ]);
    expect(errors({}, { others: [{ ...other, reel_id: "r2" }] })).toEqual([]);
    expect(errors({ keywords: ["price"] }, { others: [other] })).toEqual([]);
  });

  it("keeps links out of comments and typed-in links out of messages", () => {
    for (const publicReply of ["{{affiliate_url}}", "https://x.test", "www.x.test"]) {
      expect(errors({ publicReply })).toEqual(["publicReplyTemplate"]);
    }
    expect(errors({ privateReply: "https://x.test {{affiliate_disclosure}}" })).toEqual([
      "privateReplyTemplate",
    ]);
  });

  it("needs the link and a disclosure, in a variable or in own words", () => {
    expect(errors({ privateReply: "Hello" })).toEqual(["privateReplyTemplate"]);
    expect(errors({ privateReply: "{{affiliate_url}}" })).toEqual(["privateReplyTemplate"]);
    expect(
      errors({ privateReply: "{{affiliate_url}}\nAffiliate link — we may earn a commission." }),
    ).toEqual([]);
  });

  it("counts bytes after filling in, not characters", () => {
    const text = (n: number) => `{{affiliate_url}} {{affiliate_disclosure}} ${"ह".repeat(n)}`;
    expect(errors({ privateReply: text(300) })).toEqual([]);
    expect(errors({ privateReply: text(330) })).toEqual(["privateReplyTemplate"]);
  });

  it("warns about outdated prices, unverified links and closed comments", () => {
    const stale = { ...context.product!, price_last_verified_at: "2026-12-01T10:00:00Z" };
    const result = check(
      {},
      {
        product: stale,
        link: { ...context.link!, verification_status: "unverified" },
        reel: { ...context.reel!, is_comment_enabled: false },
      },
    );
    expect(result.errors).toEqual([]);
    expect(result.warnings.join(" ")).toMatch(/Comments were off.*isn't verified.*16 days ago/);
  });
});

describe("form", () => {
  const id = "6f1c1f0e-9a51-4f7b-8b3a-1e2d3c4b5a69";
  const form = {
    ...newAutomation({ id, product_id: id }),
    name: "Earbuds",
    affiliateLinkId: id,
  };
  const paths = (change: object) =>
    automationFormSchema
      .safeParse({ ...form, ...change })
      .error?.issues.map((issue) => issue.path[0]);

  it("starts with LINK, paused, and reads several keywords", () => {
    expect(automationFormSchema.parse(form)).toMatchObject({ keywords: ["link"], isActive: false });
    expect(
      automationFormSchema.parse({ ...form, keywords: "LINK, Price\nbuy,,link!" }).keywords,
    ).toEqual(["link", "price", "buy"]);
  });

  it("refuses unusable input, also while paused", () => {
    expect(paths({ keywords: " , ?!" })).toContain("keywords");
    expect(paths({ keywords: "x".repeat(51) })).toContain("keywords");
    expect(paths({ keywords: "a", matchMode: "contains" })).toEqual(["keywords"]);
    expect(paths({ matchMode: "regex" })).toContain("matchMode");
    expect(paths({ privateReplyTemplate: "{{nope}}" })).toContain("privateReplyTemplate");
    expect(paths({ privateReplyTemplate: "  " })).toContain("privateReplyTemplate");
    expect(paths({ publicReplyEnabled: true, publicReplyTemplate: "" })).toEqual([
      "publicReplyTemplate",
    ]);
  });

  it("keeps list filters in the URL and drops invalid ones", () => {
    const params = automationListParamsSchema.parse({ q: "a b", status: "x", reel: id, page: "2" });
    expect(automationListHref(params)).toBe(`/admin/automations?q=a+b&reel=${id}&page=2`);
  });
});
