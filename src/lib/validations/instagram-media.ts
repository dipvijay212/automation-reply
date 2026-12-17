import { z } from "zod";

export const MEDIA_KIND_LABELS = {
  reel: "Reel",
  video: "Video",
  image: "Image",
  carousel: "Carousel",
} as const;
export type MediaKind = keyof typeof MEDIA_KIND_LABELS;

export const MEDIA_AUTOMATION_LABELS = {
  enabled: "Enabled",
  disabled: "Paused",
  none: "None",
} as const;

export const MEDIA_AVAILABILITY_LABELS = {
  available: "On Instagram",
  missing: "No longer found",
} as const;

export const MEDIA_SORT_LABELS = {
  published_desc: "Newest first",
  published_asc: "Oldest first",
  synced_desc: "Recently synced",
} as const;

export const MEDIA_PAGE_SIZE = 25;
/** Filter value for posts without a product. */
export const NO_PRODUCT = "none";

const first = (value: unknown) => {
  const single = Array.isArray(value) ? value[0] : value;
  return typeof single === "string" && single.trim() === "" ? undefined : single;
};
const param = <T extends z.ZodType>(schema: T) =>
  z.preprocess(first, schema.optional()).catch(undefined);
const keyOf = <T extends Record<string, string>>(labels: T) =>
  z.enum(Object.keys(labels) as [keyof T & string, ...(keyof T & string)[]]);

export const mediaListParamsSchema = z.object({
  q: param(z.string().trim().max(100)),
  type: param(keyOf(MEDIA_KIND_LABELS)),
  product: param(z.union([z.literal(NO_PRODUCT), z.uuid()])),
  automation: param(keyOf(MEDIA_AUTOMATION_LABELS)),
  availability: param(keyOf(MEDIA_AVAILABILITY_LABELS)),
  sort: z.preprocess(first, keyOf(MEDIA_SORT_LABELS)).catch("published_desc"),
  page: z.preprocess(first, z.coerce.number().int().min(1).max(100_000)).catch(1),
});
export type MediaListParams = z.output<typeof mediaListParamsSchema>;
