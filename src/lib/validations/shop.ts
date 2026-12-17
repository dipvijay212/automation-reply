import { z } from "zod";

import { routes } from "@/lib/constants/routes";

/** Products per page on the public page. */
export const SHOP_PAGE_SIZE = 24;
export const SHOP_FEATURED_LIMIT = 6;

// -----------------------------------------------------------------------------
// URL parameters of /shop
// -----------------------------------------------------------------------------
const first = (value: unknown) => (Array.isArray(value) ? value[0] : value);
const optionalText = (schema: z.ZodString) =>
  z.preprocess((v) => first(v) || undefined, schema.optional()).catch(undefined);

export const shopParamsSchema = z.object({
  q: optionalText(z.string().trim().min(1).max(100)),
  category: optionalText(z.string().trim().min(1).max(80)),
  retailer: optionalText(z.string().regex(/^[a-z0-9][a-z0-9_]{1,39}$/)),
  page: z.preprocess(first, z.coerce.number().int().min(1).max(10_000)).catch(1),
});
export type ShopParams = z.output<typeof shopParamsSchema>;

export function shopHref(params: Partial<ShopParams>): string {
  const search = new URLSearchParams();
  if (params.q) search.set("q", params.q);
  if (params.category) search.set("category", params.category);
  if (params.retailer) search.set("retailer", params.retailer);
  if (params.page && params.page > 1) search.set("page", String(params.page));
  const query = search.toString();
  return query ? `${routes.shop}?${query}` : routes.shop;
}

export const isFiltered = ({ q, category, retailer }: ShopParams) =>
  Boolean(q || category || retailer);

/** products_product_code_format, in any case. Null for anything else. */
export function parseProductCode(value: string): string | null {
  const code = value.toUpperCase();
  return /^[A-Z0-9][A-Z0-9_-]{1,39}$/.test(code) ? code : null;
}

// -----------------------------------------------------------------------------
// Rows of the get_published_* database functions
// -----------------------------------------------------------------------------
const publicLinkSchema = z.object({
  retailer: z.string(),
  network: z.string(),
  /** Exactly as the affiliate platform issued it. Only checked, never changed. */
  url: z.string().regex(/^https?:\/\//),
});
export type PublicLink = z.output<typeof publicLinkSchema>;

export const publishedProductSchema = z.object({
  product_code: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  category: z.string().nullable(),
  image_path: z.string().nullable(),
  display_price: z.number().nullable(),
  original_price: z.number().nullable(),
  currency: z.string(),
  price_last_verified_at: z.string().nullable(),
  is_featured: z.boolean(),
  updated_at: z.string(),
  links: z.array(publicLinkSchema),
});
export type PublishedProduct = z.output<typeof publishedProductSchema>;

// -----------------------------------------------------------------------------
// Admin settings of the page
// -----------------------------------------------------------------------------
export const contactEmailSchema = z
  .string()
  .trim()
  .max(254, "This address is too long")
  .pipe(z.email("Enter a valid email address"));

/** An affiliate program whose links visitors would see. */
export const publicProgramSchema = z.object({
  network: z.string(),
  retailer: z.string(),
  links: z.number(),
});
export type PublicProgram = z.output<typeof publicProgramSchema>;
export const programKey = ({ network, retailer }: PublicProgram) => `${network}:${retailer}`;
