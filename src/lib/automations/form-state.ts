import { routes } from "@/lib/constants/routes";
import type {
  AutomationFormState,
  AutomationListParams,
  AutomationStatus,
} from "@/lib/validations/automations";
import type { MatchMode } from "@/types/domain";
import type { Tables } from "@/types/database";

import { DEFAULT_PRIVATE_REPLY, DEFAULT_PUBLIC_REPLY } from "./template";

export const newAutomation = (
  reel?: {
    id: string;
    product_id: string | null;
  },
  defaults?: {
    keywords?: string[];
    privateReplyTemplate?: string;
  },
): AutomationFormState => ({
  name: "",
  reelId: reel?.id ?? "",
  productId: reel?.product_id ?? "",
  affiliateLinkId: "",
  keywords:
    defaults?.keywords && defaults.keywords.length > 0
      ? defaults.keywords.map((k) => k.toUpperCase()).join(", ")
      : "LINK",
  matchMode: "contains_word",
  publicReplyEnabled: false,
  publicReplyTemplate: DEFAULT_PUBLIC_REPLY,
  privateReplyTemplate: defaults?.privateReplyTemplate || DEFAULT_PRIVATE_REPLY,
  isActive: false,
});

export const automationToFormState = (row: Tables<"automations">): AutomationFormState => ({
  name: row.name,
  reelId: row.reel_id ?? "",
  productId: row.product_id,
  affiliateLinkId: row.affiliate_link_id,
  keywords: row.trigger_keywords.map((keyword) => keyword.toUpperCase()).join(", "),
  matchMode: row.match_mode as MatchMode,
  publicReplyEnabled: row.public_reply_template !== null,
  publicReplyTemplate: row.public_reply_template ?? DEFAULT_PUBLIC_REPLY,
  privateReplyTemplate: row.private_reply_template ?? "",
  isActive: row.is_enabled,
});

export const automationStatus = (
  row: Pick<Tables<"automations">, "is_enabled" | "archived_at">,
): AutomationStatus => (row.archived_at ? "archived" : row.is_enabled ? "active" : "paused");

export function automationListHref(
  params: AutomationListParams,
  overrides: Partial<AutomationListParams> = {},
): string {
  const { q, status, reel, page } = { ...params, ...overrides };
  const search = new URLSearchParams();
  if (q) search.set("q", q);
  if (status) search.set("status", status);
  if (reel) search.set("reel", reel);
  if (page > 1) search.set("page", String(page));
  const query = search.toString();
  return query ? `${routes.admin.automations}?${query}` : routes.admin.automations;
}

/** First line of a caption, for lists and menus. */
export function reelLabel(reel: { caption: string | null; permalink: string | null }): string {
  const line = reel.caption?.trim().split("\n")[0] || reel.permalink || "Post without a caption";
  const characters = [...line];
  return characters.length > 70 ? `${characters.slice(0, 70).join("")}…` : line;
}
