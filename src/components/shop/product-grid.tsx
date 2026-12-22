import Link from "next/link";

import { ProductImage } from "@/components/products/product-image";
import { Badge } from "@/components/ui/badge";
import { routes } from "@/lib/constants/routes";
import type { PublishedProduct } from "@/lib/validations/shop";

import { ShopButtons } from "./shop-buttons";
import { VerifiedPrice } from "./verified-price";

export function ProductGrid({
  products,
  eagerImages = 0,
}: {
  products: PublishedProduct[];
  /** How many images are probably visible without scrolling. */
  eagerImages?: number;
}) {
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
      {products.map((product, index) => (
        <li
          key={product.product_code}
          className="relative flex flex-col overflow-hidden rounded-xl border bg-surface shadow-xs"
        >
          <div className="relative aspect-square bg-white">
            <ProductImage product={product} eager={index < eagerImages} className="p-2" />
          </div>
          <div className="flex flex-1 flex-col gap-2 border-t p-3">
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
              <span className="font-mono">{product.product_code}</span>
              {product.is_featured ? <Badge tone="accent">Featured</Badge> : null}
            </div>
            <h3 className="line-clamp-2 text-sm font-medium">
              {/* The whole card opens the product, except the buttons above it. */}
              <Link
                href={routes.shopProduct(product.product_code)}
                className="after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
              >
                {product.name}
              </Link>
            </h3>
            <div className="space-y-0.5">
              <VerifiedPrice product={product} />
              <p className="text-[11px] leading-4 text-muted">
                Check latest price on the retailer&apos;s site.
              </p>
            </div>
            <div className="relative z-10 mt-auto pt-1">
              <ShopButtons product={product} />
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}
