import { AlertTriangle } from "lucide-react";

import { formatDate } from "@/lib/utils/format";
import { PRICE_STALE_AFTER_DAYS, daysSinceVerified } from "@/lib/products/price-verification";
import { cn } from "@/lib/utils/cn";

import { PriceTag } from "./price-tag";

/**
 * Price with MRP and discount (only when both prices are valid), plus when the
 * admin last checked it. Prices are typed in by hand: this never presents them
 * as live retailer prices.
 */
export function PriceSummary({
  price,
  mrp,
  verifiedAt,
  staleAfterDays = PRICE_STALE_AFTER_DAYS,
  compact = false,
  className,
}: {
  price: number | null;
  mrp: number | null;
  verifiedAt: string | null;
  staleAfterDays?: number;
  compact?: boolean;
  className?: string;
}) {
  if (price === null) {
    return <p className={cn("text-sm text-muted", className)}>No price set</p>;
  }
  const days = daysSinceVerified(verifiedAt);
  const stale = days === null || days > staleAfterDays;

  return (
    <div className={cn("flex flex-col gap-0.5", className)}>
      <PriceTag price={price} mrp={mrp} />
      <p className={cn("flex items-center gap-1 text-xs", stale ? "text-warning" : "text-muted")}>
        {stale ? <AlertTriangle className="size-3 shrink-0" aria-hidden /> : null}
        {verifiedAt
          ? compact
            ? `Checked ${formatDate(verifiedAt)}`
            : `Entered manually · last checked on the retailer's site ${formatDate(verifiedAt)}${
                stale ? ". Check it again" : ""
              }`
          : "Not verified"}
      </p>
    </div>
  );
}
