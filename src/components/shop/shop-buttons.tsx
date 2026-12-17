import { ExternalLink } from "lucide-react";

import { buttonVariants } from "@/components/ui/button";
import { RETAILER_LABELS, labelFor } from "@/lib/constants/domain";
import { cn } from "@/lib/utils/cn";
import type { PublishedProduct } from "@/lib/validations/shop";

/**
 * Plain links to the retailer. `href` is the affiliate URL exactly as stored:
 * no redirect and no added parameters, also while clicks are counted (see
 * click-counter). The referrer is left on purpose (no `noreferrer`): Amazon
 * forbids hiding the site a click came from.
 */
export function ShopButtons({
  product,
  size = "md",
}: {
  product: Pick<PublishedProduct, "name" | "product_code" | "links">;
  size?: "md" | "lg";
}) {
  if (product.links.length === 0) {
    return <p className="text-sm text-muted">No shopping link right now</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      {product.links.map(({ retailer, url }) => {
        const label = labelFor(RETAILER_LABELS, retailer);
        return (
          <a
            key={retailer}
            href={url}
            target="_blank"
            rel="sponsored nofollow noopener"
            data-shop-code={product.product_code}
            aria-label={`Shop on ${label}: ${product.name} (affiliate link, opens in a new tab)`}
            className={cn(
              buttonVariants({ variant: retailer === "amazon" ? "accent" : "primary", size }),
              size === "md" && "h-auto min-h-11 px-1 py-1 text-center whitespace-normal",
            )}
          >
            Shop on {label}
            {/* No room for the icon in a two-column grid on a phone. */}
            <ExternalLink
              className={cn("size-4 shrink-0", size === "md" && "hidden sm:block")}
              aria-hidden
            />
          </a>
        );
      })}
      <p className="text-center text-xs text-muted">
        Affiliate link{product.links.length > 1 ? "s" : ""}
      </p>
    </div>
  );
}
