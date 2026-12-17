import { z } from "zod";

import { todayIst } from "@/lib/products/price-verification";
import { SLUG_PATTERN } from "@/lib/utils/slug";

// -----------------------------------------------------------------------------
// Product form (shared by the browser and the Server Actions)
// -----------------------------------------------------------------------------

/** Empty inputs become undefined, so optional numbers and text work with HTML forms. */
const emptyToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const optionalPrice = (label: string) =>
  z.preprocess(
    emptyToUndefined,
    z.coerce
      .number({ error: `Enter a valid ${label}` })
      .nonnegative(`${label[0]!.toUpperCase()}${label.slice(1)} can't be negative`)
      .max(10_000_000, `${label[0]!.toUpperCase()}${label.slice(1)} looks too large`)
      .multipleOf(0.01, "Use at most two decimal places")
      .optional(),
  );

export const PRODUCT_CURRENCY = "INR";

export const productFormSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Enter the product name")
      .max(200, "Keep the name under 200 characters"),
    slug: z
      .string()
      .trim()
      .min(2, "The slug needs at least 2 characters")
      .max(120, "Keep the slug under 120 characters")
      .regex(SLUG_PATTERN, "Use lowercase letters, numbers and single hyphens"),
    description: z.preprocess(
      emptyToUndefined,
      z.string().trim().max(5000, "Keep the description under 5000 characters").optional(),
    ),
    category: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .trim()
        .max(80, "Keep the category under 80 characters")
        // One spelling per category, so filters group them: "Home  Decor" -> "home decor".
        .transform((value) => value.toLowerCase().replace(/\s+/g, " "))
        .optional(),
    ),
    displayPrice: optionalPrice("price"),
    originalPrice: optionalPrice("original price"),
    priceVerifiedOn: z.preprocess(emptyToUndefined, z.iso.date("Enter a valid date").optional()),
    isActive: z.boolean(),
    isPublished: z.boolean(),
    isFeatured: z.boolean(),
  })
  .superRefine((value, ctx) => {
    if (value.originalPrice !== undefined && value.displayPrice === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["displayPrice"],
        message: "Enter the price too, or clear the original price",
      });
    }
    if (
      value.originalPrice !== undefined &&
      value.displayPrice !== undefined &&
      value.originalPrice < value.displayPrice
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["originalPrice"],
        message: "The original price (MRP) can't be lower than the price",
      });
    }
    if (value.displayPrice !== undefined && !value.priceVerifiedOn) {
      ctx.addIssue({
        code: "custom",
        path: ["priceVerifiedOn"],
        message: "Enter the date you checked this price on the retailer's site",
      });
    }
    if (value.priceVerifiedOn && value.priceVerifiedOn > todayIst()) {
      ctx.addIssue({
        code: "custom",
        path: ["priceVerifiedOn"],
        message: "The verification date can't be in the future",
      });
    }
  });

export type ProductFormInput = z.input<typeof productFormSchema>;
export type ProductFormValues = z.output<typeof productFormSchema>;

/** True when either price differs (used to insist on a fresh verification date). */
export function pricesChanged(
  before: { displayPrice?: number | null; originalPrice?: number | null },
  after: { displayPrice?: number; originalPrice?: number },
): boolean {
  const same = (a: number | null | undefined, b: number | undefined) => (a ?? undefined) === b;
  return (
    !same(before.displayPrice, after.displayPrice) ||
    !same(before.originalPrice, after.originalPrice)
  );
}

export const PRICE_REVERIFY_MESSAGE =
  "You changed the price: update the date to when you checked it on the retailer's site";

// -----------------------------------------------------------------------------
// Product list URL parameters (?q=&category=&status=&retailer=&min=&max=&sort=&page=&view=)
// -----------------------------------------------------------------------------
export const PRODUCT_SORTS = [
  "updated_desc",
  "created_desc",
  "created_asc",
  "name_asc",
  "name_desc",
  "price_asc",
  "price_desc",
  "code_asc",
  "code_desc",
] as const;
export type ProductSort = (typeof PRODUCT_SORTS)[number];

export const PRODUCT_SORT_LABELS: Record<ProductSort, string> = {
  updated_desc: "Recently updated",
  created_desc: "Newest first",
  created_asc: "Oldest first",
  name_asc: "Name A–Z",
  name_desc: "Name Z–A",
  price_asc: "Price: low to high",
  price_desc: "Price: high to low",
  code_asc: "Code: ascending",
  code_desc: "Code: descending",
};

/** "" (default) = every product that isn't archived. */
export const PRODUCT_STATUS_FILTERS = [
  "public",
  "active",
  "inactive",
  "unpublished",
  "archived",
  "all",
] as const;
export type ProductStatusFilter = (typeof PRODUCT_STATUS_FILTERS)[number];

export const PRODUCT_STATUS_FILTER_LABELS: Record<ProductStatusFilter, string> = {
  public: "Live on public page",
  active: "Active",
  inactive: "Inactive",
  unpublished: "Not published",
  archived: "Archived",
  all: "All, including archived",
};

export const PRODUCT_VIEWS = ["table", "grid"] as const;
export type ProductView = (typeof PRODUCT_VIEWS)[number];

export const PRODUCT_PAGE_SIZE = 24;

const first = (value: unknown) => (Array.isArray(value) ? value[0] : value);
const optionalParam = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => emptyToUndefined(first(v)), schema.optional()).catch(undefined);

export const productListParamsSchema = z.object({
  q: optionalParam(z.string().trim().max(100)),
  category: optionalParam(z.string().trim().max(80)),
  status: optionalParam(z.enum(PRODUCT_STATUS_FILTERS)),
  retailer: optionalParam(z.string().regex(/^[a-z0-9][a-z0-9_]{1,39}$/)),
  min: optionalParam(z.coerce.number().nonnegative().max(10_000_000)),
  max: optionalParam(z.coerce.number().nonnegative().max(10_000_000)),
  sort: z.preprocess(first, z.enum(PRODUCT_SORTS)).catch("updated_desc"),
  page: z.preprocess(first, z.coerce.number().int().min(1).max(100_000)).catch(1),
  view: z.preprocess(first, z.enum(PRODUCT_VIEWS)).catch("table"),
});
export type ProductListParams = z.output<typeof productListParamsSchema>;

export const productIdSchema = z.uuid();
