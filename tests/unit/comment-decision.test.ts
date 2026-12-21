import { describe, expect, it } from "vitest";

import {
  decideComment,
  type CommentContext,
  type ContextAutomation,
  type QueuedComment,
} from "../../supabase/functions/_shared/automation/decide.ts";

/** Which comments get a private reply, and the reason when they don't. */
const NOW = new Date("2026-12-17T10:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

const comment: QueuedComment = {
  eventId: "event",
  attempt: 1,
  accountId: "acc",
  igEntryId: "1784",
  commentId: "c1",
  text: "Link please!",
  fromId: "998",
  fromUsername: "someone",
  mediaIds: ["501"],
  commentedAt: ago(60_000),
};
const automation: ContextAutomation = {
  id: "a1",
  reel_id: "reel",
  is_enabled: true,
  trigger_keywords: ["link"],
  match_mode: "contains_word",
  public_reply_template: "Thanks! Please check your DM.",
  private_reply_template: "{{product_name}} {{price}} {{affiliate_url}}",
  product: {
    name: "Earbuds",
    product_code: "P1",
    display_price: 1299,
    currency: "INR",
    is_active: true,
    archived_at: null,
  },
  link: {
    retailer: "amazon",
    affiliate_url: "https://shop.test/x",
    is_active: true,
    verification_status: "verified",
    allowed_channels: ["instagram_dm"],
  },
};
const context: CommentContext = {
  account: {
    ig_user_id: "1784",
    username: "dealkhoj",
    is_active: true,
    health: "ok",
    token_expires_at: "2027-02-01T00:00:00Z",
  },
  reel: { id: "reel" },
  automations: [automation],
  already_replied: false,
};
const decide = (
  c: Partial<QueuedComment> = {},
  x: Partial<CommentContext> = {},
  a: Partial<ContextAutomation> = {},
) =>
  decideComment(
    { ...comment, ...c },
    { ...context, automations: [{ ...automation, ...a }], ...x },
    NOW,
  );
const reason = (...args: Parameters<typeof decide>) => {
  const decision = decide(...args);
  return decision.action === "ignore" ? decision.code : "reply";
};

it("fills in both replies and sets the 7-day deadline", () => {
  expect(decide()).toEqual({
    action: "reply",
    automationId: "a1",
    privateText: "Earbuds ₹1,299 https://shop.test/x",
    publicText: "Thanks! Please check your DM.",
    deadline: new Date(NOW.getTime() - 60_000 + 7 * DAY).toISOString(),
  });
  expect(decide({}, {}, { public_reply_template: null })).toMatchObject({ publicText: null });
});

describe("keywords", () => {
  it("match after normalising, in every mode", () => {
    for (const [text, mode, expected] of [
      ["LINK!!!", "contains_word", "reply"],
      ["pls send the  link.", "contains_word", "reply"],
      ["links", "contains_word", "no_keyword_match"],
      ["#Link", "exact", "reply"],
      ["link please", "exact", "no_keyword_match"],
      ["blinked", "contains", "reply"],
      ["nice", "contains", "no_keyword_match"],
      ["", "contains_word", "no_keyword_match"],
      [null, "contains_word", "no_keyword_match"],
    ] as const) {
      expect([text, reason({ text }, {}, { match_mode: mode })]).toEqual([text, expected]);
    }
  });

  it("pick one automation when two match, skipping paused ones", () => {
    const two = (first: Partial<ContextAutomation>) =>
      decide(
        { text: "link price" },
        {
          automations: [
            { ...automation, ...first },
            { ...automation, id: "a2" },
          ],
        },
      );
    expect(two({ trigger_keywords: ["price"] })).toMatchObject({ automationId: "a1" });
    expect(two({ is_enabled: false })).toMatchObject({ automationId: "a2" });
  });
});

describe("posts and automations", () => {
  it("tells unknown posts, missing and paused automations apart", () => {
    expect(reason({}, { reel: null, automations: [] })).toBe("unknown_reel");
    expect(reason({}, { automations: [] })).toBe("no_automation");
    expect(reason({}, {}, { is_enabled: false })).toBe("automation_inactive");
    // An automation for all posts also covers posts that aren't synced.
    expect(reason({}, { reel: null }, { reel_id: null })).toBe("reply");
  });
});

describe("eligibility", () => {
  it("needs a working connection to the account the comment was sent to", () => {
    const account = context.account!;
    expect(reason({}, { account: null })).toBe("invalid_connection");
    expect(reason({}, { account: { ...account, token_expires_at: null } })).toBe("reply");
    for (const broken of [
      { is_active: false },
      { health: "token_invalid" },
      { token_expires_at: ago(1) },
    ]) {
      expect(reason({}, { account: { ...account, ...broken } })).toBe("invalid_connection");
    }
    expect(reason({ igEntryId: "1" })).toBe("wrong_account");
  });

  it("ignores our own comments and events without IDs", () => {
    expect(reason({ fromId: "1784" })).toBe("own_comment");
    expect(reason({ fromId: null, fromUsername: "DealKhoj" })).toBe("own_comment");
    expect(reason({ commentId: null })).toBe("invalid_event");
    expect(reason({ mediaIds: [] })).toBe("invalid_event");
  });

  it("stops at 7 days, and after an earlier reply", () => {
    expect(reason({ commentedAt: ago(7 * DAY - 1) })).toBe("reply");
    expect(reason({ commentedAt: ago(7 * DAY) })).toBe("reply_window_expired");
    expect(reason({}, { already_replied: true })).toBe("already_replied");
  });

  it("checks the product, the link and its approval for DMs", () => {
    const product = automation.product!;
    const link = automation.link!;
    expect(reason({}, {}, { product: null })).toBe("product_missing");
    expect(reason({}, {}, { product: { ...product, is_active: false } })).toBe("product_inactive");
    expect(reason({}, {}, { product: { ...product, archived_at: ago(1) } })).toBe(
      "product_inactive",
    );
    expect(reason({}, {}, { link: null })).toBe("link_missing");
    expect(reason({}, {}, { link: { ...link, is_active: false } })).toBe("link_inactive");
    expect(reason({}, {}, { link: { ...link, verification_status: "broken" } })).toBe(
      "link_inactive",
    );
    expect(reason({}, {}, { link: { ...link, allowed_channels: ["public_page"] } })).toBe(
      "dm_not_approved",
    );
  });

  it("never sends an unfilled variable or more than 1000 bytes", () => {
    const priceless = { ...automation.product!, display_price: null };
    expect(reason({}, {}, { product: priceless })).toBe("template_invalid");
    expect(reason({}, {}, { private_reply_template: "{{unknown}}" })).toBe("template_invalid");
    expect(reason({}, {}, { private_reply_template: null })).toBe("template_invalid");
    expect(reason({}, {}, { private_reply_template: "₹".repeat(333) })).toBe("reply");
    expect(reason({}, {}, { private_reply_template: "₹".repeat(334) })).toBe("template_invalid");
    // Only the optional public reply is dropped.
    expect(
      decide(
        {},
        {},
        {
          product: priceless,
          private_reply_template: "{{affiliate_url}}",
          public_reply_template: "It costs {{price}}",
        },
      ),
    ).toMatchObject({ action: "reply", publicText: null });
  });
});
