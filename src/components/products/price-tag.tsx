import { cn } from "@/lib/utils/cn";
import { formatCurrency } from "@/lib/utils/format";
import { discountPercent } from "@/lib/utils/pricing";

/** Deal price with struck-through MRP and discount, e.g. ₹499 ~~₹999~~ 50% off. */
export function PriceTag({
  price,
  mrp,
  className,
}: {
  price: number;
  mrp?: number | null;
  className?: string;
}) {
  const discount = discountPercent(price, mrp);
  return (
    <p className={cn("flex flex-wrap items-baseline gap-x-2", className)}>
      <span className="text-base font-semibold tabular-nums">{formatCurrency(price)}</span>
      {discount != null && mrp ? (
        <>
          <span className="text-sm text-muted tabular-nums line-through">
            {formatCurrency(mrp)}
          </span>
          <span className="text-sm font-medium text-success">{discount}% off</span>
        </>
      ) : null}
    </p>
  );
}
