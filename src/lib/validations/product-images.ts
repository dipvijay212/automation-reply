import { z } from "zod";

import {
  PRODUCT_IMAGE_TYPES,
  formatBytes,
  getProductImageMaxBytes,
} from "@/lib/product-images/config";

export const RIGHTS_REQUIRED_MESSAGE =
  "Confirm that you own this image or are authorised to use it.";

export const createProductImageUploadSchema = z.object({
  productId: z.uuid(),
  mimeType: z.enum(PRODUCT_IMAGE_TYPES, { error: "Use a JPG, PNG or WebP image." }),
  sizeBytes: z
    .number()
    .int()
    .positive("The file is empty.")
    .refine((size) => size <= getProductImageMaxBytes(), {
      error: () => `Images can be at most ${formatBytes(getProductImageMaxBytes())}.`,
    }),
  rightsConfirmed: z.literal(true, { error: RIGHTS_REQUIRED_MESSAGE }),
});
export type CreateProductImageUploadInput = z.infer<typeof createProductImageUploadSchema>;

export const productImageIdSchema = z.object({ imageId: z.uuid() });
export const productIdSchema = z.object({ productId: z.uuid() });
