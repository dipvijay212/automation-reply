import { z } from "zod";

import { normalizeKeyword } from "@/lib/utils/keywords";
import { SLUG_PATTERN } from "@/lib/utils/slug";

export const uuidSchema = z.uuid();

export const slugSchema = z
  .string()
  .trim()
  .min(2, "Must be at least 2 characters")
  .max(64, "Must be at most 64 characters")
  .regex(SLUG_PATTERN, "Use lowercase letters, numbers and single hyphens");

export const httpUrlSchema = z
  .url({ protocol: /^https?$/, message: "Enter a valid http(s) URL" })
  .trim();

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const nonEmptyTrimmed = (label: string, max = 255) =>
  z
    .string()
    .trim()
    .min(1, `${label} is required`)
    .max(max, `${label} must be at most ${max} characters`);

/** Positive price in rupees with at most two decimals. */
export const priceSchema = z.coerce
  .number({ message: "Enter a valid amount" })
  .nonnegative("Amount cannot be negative")
  .multipleOf(0.01, "Use at most two decimal places");

export const keywordSchema = z
  .string()
  .transform(normalizeKeyword)
  .pipe(z.string().min(1, "Keyword is required").max(50, "Keep keywords under 50 characters"));
