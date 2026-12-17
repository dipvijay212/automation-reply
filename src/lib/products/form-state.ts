import type { Product } from "@/types/domain";

import { toIstDate } from "./price-verification";

/** Raw product form state: inputs hold strings; the schema converts them. */
export type ProductFormState = {
  name: string;
  slug: string;
  description: string;
  category: string;
  displayPrice: string;
  originalPrice: string;
  priceVerifiedOn: string;
  isActive: boolean;
  isPublished: boolean;
  isFeatured: boolean;
};

/** New products start active but unpublished, so nothing goes public by accident. */
export const EMPTY_PRODUCT_FORM: ProductFormState = {
  name: "",
  slug: "",
  description: "",
  category: "",
  displayPrice: "",
  originalPrice: "",
  priceVerifiedOn: "",
  isActive: true,
  isPublished: false,
  isFeatured: false,
};

export function productToFormState(product: Product): ProductFormState {
  return {
    name: product.name,
    slug: product.slug,
    description: product.description ?? "",
    category: product.category ?? "",
    displayPrice: product.display_price?.toString() ?? "",
    originalPrice: product.original_price?.toString() ?? "",
    priceVerifiedOn: product.price_last_verified_at
      ? toIstDate(product.price_last_verified_at)
      : "",
    isActive: product.is_active,
    isPublished: product.is_published,
    isFeatured: product.is_featured,
  };
}
