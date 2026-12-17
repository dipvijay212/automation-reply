import { priceWarning } from "@/lib/affiliate-links/link-checks";
import { sharedTriggers, type KeywordMatchMode } from "@/lib/utils/keywords";
import type { Tables } from "@/types/database";

import { templateValues } from "../../../supabase/functions/_shared/automation/values.ts";

import {
  MAX_DM_BYTES,
  byteLength,
  containsUrl,
  hasDisclosure,
  renderTemplate,
  templateProblem,
  usedVariables,
} from "./template";

export { templateValues };

/** Everything a decision about an automation needs, for the form and the server. */
export type AutomationReel = Pick<
  Tables<"instagram_reels">,
  | "id"
  | "caption"
  | "permalink"
  | "published_at"
  | "product_id"
  | "missing_since"
  | "is_comment_enabled"
>;
export type AutomationProduct = Pick<
  Tables<"products">,
  | "id"
  | "name"
  | "product_code"
  | "display_price"
  | "currency"
  | "price_last_verified_at"
  | "is_active"
  | "archived_at"
>;
export type AutomationLink = Pick<
  Tables<"affiliate_links">,
  | "id"
  | "product_id"
  | "retailer"
  | "affiliate_url"
  | "allowed_channels"
  | "is_active"
  | "verification_status"
>;
export type ActiveAutomation = Pick<
  Tables<"automations">,
  "id" | "name" | "reel_id" | "trigger_keywords" | "match_mode"
>;

export type AutomationDraft = {
  keywords: readonly string[];
  matchMode: string;
  /** Null while the public reply is off. */
  publicReply: string | null;
  privateReply: string;
};
export type AutomationContext = {
  reel: AutomationReel | null;
  product: AutomationProduct | null;
  link: AutomationLink | null;
  /** Other active automations. */
  others: readonly ActiveAutomation[];
};

export type AutomationField =
  | "reelId"
  | "productId"
  | "affiliateLinkId"
  | "keywords"
  | "publicReplyTemplate"
  | "privateReplyTemplate";
export type AutomationCheck = {
  /** Reasons it can't be active. */
  errors: { field: AutomationField; message: string }[];
  /** It can be active, but the admin should know. */
  warnings: string[];
};

/** Why the link can't go out by DM. Same rule as private.affiliate_link_allowed(). */
export function dmBlocker(link: AutomationLink): string | null {
  if (!link.is_active) return "This link is inactive";
  if (link.verification_status === "broken") return "This link is marked as not working";
  if (!link.allowed_channels.includes("instagram_dm")) {
    return "This link isn't approved for Instagram DM";
  }
  return null;
}

/** Checks before activation. The database repeats the ones that must never slip. */
export function checkAutomation(
  draft: AutomationDraft,
  { reel, product, link, others }: AutomationContext,
  now: Date = new Date(),
): AutomationCheck {
  const errors: AutomationCheck["errors"] = [];
  const warnings: string[] = [];
  const fail = (field: AutomationField, message: string) => errors.push({ field, message });

  if (!reel) fail("reelId", "Choose a reel");
  else if (reel.missing_since) fail("reelId", "This post is no longer on Instagram");
  else if (reel.is_comment_enabled === false) {
    warnings.push("Comments were off on this post at the last sync, so nothing can trigger it.");
  }

  if (!product) fail("productId", "Choose a product");
  else if (product.archived_at) fail("productId", "This product is archived");
  else if (!product.is_active) fail("productId", "This product is inactive");

  if (!link) fail("affiliateLinkId", "Choose an affiliate link");
  else if (product && link.product_id !== product.id) {
    fail("affiliateLinkId", "This link belongs to another product");
  } else {
    const blocker = dmBlocker(link);
    if (blocker) fail("affiliateLinkId", blocker);
    else if (link.verification_status !== "verified") {
      warnings.push("The affiliate link isn't verified. Open it and check where it goes.");
    }
  }

  if (draft.keywords.length === 0) fail("keywords", "Add at least one keyword");
  for (const other of others) {
    if (!reel || other.reel_id !== reel.id) continue;
    const shared = sharedTriggers(
      { keywords: draft.keywords, mode: draft.matchMode as KeywordMatchMode },
      { keywords: other.trigger_keywords, mode: other.match_mode as KeywordMatchMode },
    );
    if (shared.length > 0) {
      const words = shared.map((word) => word.toUpperCase()).join(", ");
      fail("keywords", `“${other.name}” is active on this reel and also reacts to ${words}`);
    }
  }

  const values = templateValues(product, link);
  const used = new Set<string>();
  for (const [field, template] of [
    ["publicReplyTemplate", draft.publicReply],
    ["privateReplyTemplate", draft.privateReply],
  ] as const) {
    if (template === null) continue;
    const problem = template.trim() === "" ? "Write a message" : templateProblem(template);
    if (problem) fail(field, problem);
    for (const name of usedVariables(template)) used.add(name);
    if (usedVariables(template).has("price") && product && product.display_price === null) {
      fail(field, "This product has no price. Add one or remove {{price}}");
    }
  }

  if (draft.publicReply !== null) {
    if (containsUrl(draft.publicReply) || usedVariables(draft.publicReply).has("affiliate_url")) {
      fail("publicReplyTemplate", "Links can't be posted in public comments");
    }
  }
  if (containsUrl(draft.privateReply)) {
    fail("privateReplyTemplate", "Use {{affiliate_url}} instead of typing a link");
  } else if (!usedVariables(draft.privateReply).has("affiliate_url")) {
    fail("privateReplyTemplate", "Add {{affiliate_url}}, or people get no link");
  } else if (!hasDisclosure(draft.privateReply)) {
    fail("privateReplyTemplate", "Say that it's an affiliate link: add {{affiliate_disclosure}}");
  }
  const size = byteLength(renderTemplate(draft.privateReply, values));
  if (size > MAX_DM_BYTES) {
    fail("privateReplyTemplate", `Too long: ${size} of ${MAX_DM_BYTES} bytes once filled in`);
  }

  if (product && used.has("price")) {
    const stale = priceWarning(product, now);
    if (stale) warnings.push(`${stale} The message shows it.`);
  }
  return { errors, warnings };
}
