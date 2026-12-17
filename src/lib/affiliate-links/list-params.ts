import { routes } from "@/lib/constants/routes";
import type { LinkListParams } from "@/lib/validations/affiliate-links";

const FILTERS = [
  "q",
  "product",
  "retailer",
  "network",
  "status",
  "verification",
  "channel",
] as const;

/** Link list URL with only the non-default parameters. */
export function linkListHref(
  params: LinkListParams,
  overrides: Partial<LinkListParams> = {},
): string {
  const merged = { ...params, ...overrides };
  const search = new URLSearchParams();
  for (const key of FILTERS) {
    const value = merged[key];
    if (value) search.set(key, value);
  }
  if (merged.sort !== "updated_desc") search.set("sort", merged.sort);
  if (merged.page > 1) search.set("page", String(merged.page));
  const query = search.toString();
  return query ? `${routes.admin.affiliateLinks}?${query}` : routes.admin.affiliateLinks;
}

export const hasLinkFilters = (params: LinkListParams) =>
  FILTERS.some((key) => Boolean(params[key]));

export const NO_LINK_FILTERS = Object.fromEntries(
  FILTERS.map((key) => [key, undefined]),
) as Partial<LinkListParams>;
