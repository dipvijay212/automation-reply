import { AFFILIATE_DISCLOSURE, type TemplateValues } from "./template.ts";

/** Includes retailers that older links may still use. */
export const RETAILER_LABELS = {
  amazon: "Amazon",
  flipkart: "Flipkart",
  myntra: "Myntra",
  ajio: "AJIO",
  meesho: "Meesho",
  nykaa: "Nykaa",
  other: "Other",
} as const;

export function formatCurrency(amount: number, currency = "INR", locale = "en-IN"): string {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    maximumFractionDigits: Number.isInteger(amount) ? 0 : 2,
  }).format(amount);
}

type Product = {
  name: string;
  product_code: string;
  display_price: number | null;
  currency: string;
};
type Link = { retailer: string; affiliate_url: string };

export function templateValues(product: Product | null, link: Link | null): TemplateValues {
  const labels: Record<string, string> = RETAILER_LABELS;
  return {
    product_name: product?.name,
    product_code: product?.product_code,
    price:
      product && product.display_price !== null
        ? formatCurrency(product.display_price, product.currency)
        : undefined,
    retailer: link ? (labels[link.retailer] ?? link.retailer) : undefined,
    affiliate_url: link?.affiliate_url,
    affiliate_disclosure: AFFILIATE_DISCLOSURE,
  };
}
