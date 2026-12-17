import { PriceTag } from "@/components/products/price-tag";
import { formatDate } from "@/lib/utils/format";
import type { PublishedProduct } from "@/lib/validations/shop";

/** The price an admin saw on the retailer's site, with the day it was checked. */
export function VerifiedPrice({
  product,
}: {
  product: Pick<PublishedProduct, "display_price" | "original_price" | "price_last_verified_at">;
}) {
  if (product.display_price === null || !product.price_last_verified_at) {
    return <p className="text-sm text-muted">See the price at the retailer</p>;
  }
  return (
    <div>
      <PriceTag price={product.display_price} mrp={product.original_price} />
      <p className="text-xs text-muted">
        Last verified{" "}
        <time dateTime={product.price_last_verified_at}>
          {formatDate(product.price_last_verified_at, {
            dateStyle: "medium",
            timeZone: "Asia/Kolkata",
          })}
        </time>
      </p>
    </div>
  );
}
