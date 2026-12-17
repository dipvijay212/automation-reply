import { PRICE_STALE_AFTER_DAYS, daysSinceVerified } from "@/lib/products/price-verification";

/**
 * Checks on pasted links. They only look at the text: nothing here fetches a
 * retailer page, and links are never changed, so tracking parameters survive
 * exactly as the affiliate platform generated them.
 */

/** Why a link can't be saved, or null. Mirrors private.guard_affiliate_link(). */
export function linkUrlProblem(value: string): string | null {
  if (value.length > 2048) return "Links can be at most 2048 characters";
  if (/[\s\\]|\p{Cc}/u.test(value)) return "The link can't contain spaces or backslashes";
  if (!/^https:\/\/[^/]/.test(value)) {
    return /^[a-z][a-z0-9+.-]*:/i.test(value)
      ? "Only https:// links are allowed"
      : "Paste the full link, starting with https://";
  }
  if (!URL.canParse(value)) return "This isn't a valid link";
  const url = new URL(value);
  if (url.username || url.password || /^https:\/\/[^/?#]*@/.test(value)) {
    return "The link can't contain a username or password";
  }
  if (!/\.[a-z][a-z0-9-]*$/i.test(url.hostname)) return "The link needs a real website address";
  return null;
}

const RETAILER_HOSTS: Record<string, string[]> = {
  amazon: ["amazon.in", "amazon.com", "amzn.in", "amzn.to"],
  flipkart: ["flipkart.com"],
};

function isOnHost(value: string, hosts: string[]): boolean {
  if (!URL.canParse(value)) return false;
  const host = new URL(value).hostname;
  return hosts.some((h) => host === h || host.endsWith(`.${h}`));
}

/** False only when the retailer is known and the URL belongs to another site. */
export function matchesRetailer(url: string, retailer: string): boolean {
  const hosts = RETAILER_HOSTS[retailer];
  return !hosts || isOnHost(url, hosts);
}

/** The retailer a network is limited to, if any. */
export const NETWORK_RETAILER: Record<string, string> = {
  amazon_associates: "amazon",
  flipkart_affiliate: "flipkart",
};

/** Signs that a pasted affiliate link may not earn commission. Advice only. */
export function trackingWarning(link: {
  original_url: string;
  affiliate_url: string;
  affiliate_network: string;
}): string | null {
  if (!link.affiliate_url || !URL.canParse(link.affiliate_url)) return null;
  if (link.affiliate_url === link.original_url) {
    return "The affiliate link is the same as the product link, so it has no tracking.";
  }
  const params = new URL(link.affiliate_url).searchParams;
  if (
    link.affiliate_network === "amazon_associates" &&
    isOnHost(link.affiliate_url, ["amazon.in", "amazon.com"]) &&
    !params.has("tag")
  ) {
    return "This Amazon link has no tag= parameter, so it may not earn commission.";
  }
  if (
    link.affiliate_network === "flipkart_affiliate" &&
    isOnHost(link.affiliate_url, ["flipkart.com"]) &&
    !params.has("affid")
  ) {
    return "This Flipkart link has no affid= parameter, so it may not earn commission.";
  }
  return null;
}

export type LinkHealth = {
  original_url: string;
  affiliate_url: string;
  affiliate_network: string;
  commission_rate: number | null;
  allowed_channels: string[];
  verification_status: string;
  display_price: number | null;
  price_last_verified_at: string | null;
};

/** Everything the admin should know before promoting a link. */
export function linkWarnings(link: LinkHealth, now: Date = new Date()): string[] {
  const warnings: string[] = [];
  if (link.verification_status === "broken") {
    warnings.push("Marked as not working, so it isn't used on any channel.");
  } else if (link.verification_status === "unverified") {
    warnings.push("Link not verified. Open it and check that it reaches the right product.");
  }
  if (link.allowed_channels.length === 0) {
    warnings.push("No channel is approved, so this link can't be promoted anywhere.");
  }
  if (link.commission_rate === null) warnings.push("Commission rate unknown.");
  const price = priceWarning(link, now);
  if (price) warnings.push(price);
  const tracking = trackingWarning(link);
  if (tracking) warnings.push(tracking);
  return warnings;
}

export function priceWarning(
  product: Pick<LinkHealth, "display_price" | "price_last_verified_at">,
  now: Date = new Date(),
): string | null {
  if (product.display_price === null) return null;
  const days = daysSinceVerified(product.price_last_verified_at, now);
  if (days === null) return "The product's price has never been checked.";
  if (days <= PRICE_STALE_AFTER_DAYS) return null;
  return `Price may be outdated: last checked ${days} days ago.`;
}
