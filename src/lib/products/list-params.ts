import { routes } from "@/lib/constants/routes";
import type { ProductListParams } from "@/lib/validations/products";

/** Product list URL with only the non-default parameters. */
export function productListHref(
  params: ProductListParams,
  overrides: Partial<ProductListParams> = {},
): string {
  const merged = { ...params, ...overrides };
  const search = new URLSearchParams();
  if (merged.q) search.set("q", merged.q);
  if (merged.category) search.set("category", merged.category);
  if (merged.status) search.set("status", merged.status);
  if (merged.retailer) search.set("retailer", merged.retailer);
  if (merged.min !== undefined) search.set("min", String(merged.min));
  if (merged.max !== undefined) search.set("max", String(merged.max));
  if (merged.sort !== "updated_desc") search.set("sort", merged.sort);
  if (merged.page > 1) search.set("page", String(merged.page));
  if (merged.view !== "table") search.set("view", merged.view);
  const query = search.toString();
  return query ? `${routes.admin.products}?${query}` : routes.admin.products;
}

export function hasActiveFilters(params: ProductListParams): boolean {
  return Boolean(
    params.q ||
    params.category ||
    params.status ||
    params.retailer ||
    params.min !== undefined ||
    params.max !== undefined,
  );
}
