import { z } from "zod";

export const TOP_LIST_PAGE_SIZE = 10;

export const PRODUCT_SORTS = ["replies", "clicks"] as const;
export type ProductSort = (typeof PRODUCT_SORTS)[number];

const first = (value: unknown) => (Array.isArray(value) ? value[0] : value);
const pageParam = z.preprocess(first, z.coerce.number().int().min(1).max(100_000)).catch(1);

/** The date range is parsed separately (parseDateRange). */
export const analyticsParamsSchema = z.object({
  sort: z.preprocess(first, z.enum(PRODUCT_SORTS)).catch("replies"),
  products: pageParam,
  reels: pageParam,
});
export type AnalyticsParams = z.output<typeof analyticsParamsSchema>;

/** Defaults are left out of the URL. */
export const analyticsQuery = ({ sort, products, reels }: AnalyticsParams) => ({
  sort: sort === "replies" ? undefined : sort,
  products: products > 1 ? products : undefined,
  reels: reels > 1 ? reels : undefined,
});

/** Sent by the shop pages: which product and what happened. Nothing else. */
export const shopEventSchema = z.strictObject({
  event: z.enum(["product_view", "product_click", "list_click"]),
  code: z.string().max(40),
});
