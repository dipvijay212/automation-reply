import { z } from "zod";

import { AFFILIATE_NETWORK_LABELS, EARNING_STATUSES } from "@/lib/constants/domain";

export const EARNINGS_PAGE_SIZE = 25;
/** Same limit as public.import_earnings(). */
export const MAX_IMPORT_ROWS = 1000;
/** Characters. Server Actions accept 1 MB. */
export const MAX_IMPORT_SIZE = 500_000;

const NETWORKS = Object.keys(AFFILIATE_NETWORK_LABELS) as (keyof typeof AFFILIATE_NETWORK_LABELS)[];

const optionalText = (label: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be at most ${max} characters`)
    .transform((value) => value || null);

/** One commission. Used by the form and for every row of an import. */
export const earningSchema = z.object({
  earned_on: z.iso
    .date("Enter a date")
    .refine((date) => date >= "2000-01-01" && date <= "2100-01-01", "Enter a valid date"),
  affiliate_network: z.enum(NETWORKS, "Choose a program"),
  status: z.enum(EARNING_STATUSES, "Choose estimated, pending, confirmed or paid"),
  amount: z
    .string()
    .trim()
    // Indian and western grouping, e.g. ₹1,23,456.50. Negative: taken back.
    .transform((value) => value.replace(/[₹,\s]/g, ""))
    .pipe(z.string().regex(/^-?\d{1,10}(\.\d{1,2})?$/, "Enter an amount in rupees, e.g. 125.50"))
    .transform(Number)
    .refine((value) => value !== 0, "The amount can't be 0"),
  reference: optionalText("Reference", 100),
  note: optionalText("Note", 300),
});
export type Earning = z.output<typeof earningSchema>;
export type EarningInput = z.input<typeof earningSchema>;

const first = (value: unknown) => (Array.isArray(value) ? value[0] : value);
/** The date range is parsed separately (parseDateRange). */
export const earningsParamsSchema = z.object({
  status: z.preprocess(first, z.enum(EARNING_STATUSES).optional()).catch(undefined),
  network: z.preprocess(first, z.enum(NETWORKS).optional()).catch(undefined),
  page: z.preprocess(first, z.coerce.number().int().min(1).max(100_000)).catch(1),
});
export type EarningsParams = z.output<typeof earningsParamsSchema>;

export const earningsQuery = ({ status, network, page }: EarningsParams) => ({
  status,
  network,
  page: page > 1 ? page : undefined,
});
