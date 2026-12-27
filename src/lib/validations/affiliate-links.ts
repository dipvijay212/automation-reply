import { z } from "zod";

import {
  NETWORK_RETAILER,
  linkUrlProblem,
  matchesRetailer,
} from "@/lib/affiliate-links/link-checks";
import {
  AFFILIATE_NETWORKS,
  LINK_VERIFICATION_STATUSES,
  PROMOTION_CHANNELS,
  RETAILERS,
  RETAILER_LABELS,
  labelFor,
} from "@/lib/constants/domain";
import { todayIst } from "@/lib/products/price-verification";

const emptyToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

/** Kept verbatim apart from surrounding whitespace. */
const link = (required: string) =>
  z
    .string()
    .trim()
    .superRefine((value, ctx) => {
      const message = value === "" ? required : linkUrlProblem(value);
      if (message) ctx.addIssue({ code: "custom", message });
    });

const slug = (message: string) => z.string().regex(/^[a-z0-9][a-z0-9_]{1,39}$/, message);
const channels = z.array(z.enum(PROMOTION_CHANNELS)).max(PROMOTION_CHANNELS.length);

export const affiliateLinkFormSchema = z
  .object({
    productId: z.uuid("Choose a product"),
    // Older links may use other slugs; the service allows those only unchanged.
    retailer: slug("Choose a retailer"),
    affiliateNetwork: slug("Choose a network"),
    /** Optional: the form asks only for the link people get. Empty means the same link. */
    originalUrl: z
      .string()
      .trim()
      .superRefine((value, ctx) => {
        const message = value === "" ? null : linkUrlProblem(value);
        if (message) ctx.addIssue({ code: "custom", message });
      }),
    affiliateUrl: link("Paste the affiliate link you generated"),
    commissionRate: z.preprocess(
      emptyToUndefined,
      z.coerce
        .number({ error: "Enter a percentage, or leave it empty if unknown" })
        .min(0, "Commission can't be negative")
        .max(100, "Commission can't be more than 100%")
        .multipleOf(0.01, "Use at most two decimal places")
        .optional(),
    ),
    channels,
    /** Channels whose program terms the admin confirmed in this edit. */
    confirmedChannels: channels,
    isActive: z.boolean(),
    verificationStatus: z.enum(LINK_VERIFICATION_STATUSES),
    lastVerifiedOn: z.preprocess(emptyToUndefined, z.iso.date("Enter a valid date").optional()),
    notes: z.preprocess(
      emptyToUndefined,
      z.string().trim().max(2000, "Keep notes under 2000 characters").optional(),
    ),
  })
  .superRefine((value, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });

    if (
      value.originalUrl !== "" &&
      value.originalUrl !== value.affiliateUrl &&
      linkUrlProblem(value.originalUrl) === null
    ) {
      if (!matchesRetailer(value.originalUrl, value.retailer)) {
        issue("originalUrl", `This link isn't on ${labelFor(RETAILER_LABELS, value.retailer)}`);
      }
    }
    const only = NETWORK_RETAILER[value.affiliateNetwork];
    if (only && value.retailer && only !== value.retailer) {
      issue("affiliateNetwork", `This network only covers ${labelFor(RETAILER_LABELS, only)}`);
    }
    if (value.verificationStatus !== "unverified" && !value.lastVerifiedOn) {
      issue("lastVerifiedOn", "Enter the date you checked the link");
    }
    if (value.lastVerifiedOn && value.lastVerifiedOn > todayIst()) {
      issue("lastVerifiedOn", "The verification date can't be in the future");
    }
  });
export type AffiliateLinkFormValues = z.output<typeof affiliateLinkFormSchema>;

export const isSupportedRetailer = (value: string) =>
  (RETAILERS as readonly string[]).includes(value);
export const isSupportedNetwork = (value: string) =>
  (AFFILIATE_NETWORKS as readonly string[]).includes(value);

// -----------------------------------------------------------------------------
// List URL parameters
// -----------------------------------------------------------------------------
export const LINK_SORT_LABELS = {
  updated_desc: "Recently updated",
  created_desc: "Newest first",
  product_asc: "Product A–Z",
  verified_asc: "Needs checking first",
  commission_desc: "Highest commission",
} as const;
export type LinkSort = keyof typeof LINK_SORT_LABELS;

export const LINK_PAGE_SIZE = 25;

const first = (value: unknown) => (Array.isArray(value) ? value[0] : value);
const param = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => emptyToUndefined(first(v)), schema.optional()).catch(undefined);

export const linkListParamsSchema = z.object({
  q: param(z.string().trim().max(100)),
  product: param(z.uuid()),
  retailer: param(slug("")),
  network: param(slug("")),
  status: param(z.enum(["active", "inactive"])),
  verification: param(z.enum(LINK_VERIFICATION_STATUSES)),
  channel: param(z.enum(PROMOTION_CHANNELS)),
  sort: z
    .preprocess(first, z.enum(Object.keys(LINK_SORT_LABELS) as [LinkSort, ...LinkSort[]]))
    .catch("updated_desc"),
  page: z.preprocess(first, z.coerce.number().int().min(1).max(100_000)).catch(1),
});
export type LinkListParams = z.output<typeof linkListParamsSchema>;
