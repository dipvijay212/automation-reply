/**
 * Discount as a whole percentage, or null unless both prices are valid:
 * finite, price above zero and below the original price (MRP). Discounts that
 * round to 0% are not shown either.
 */
export function discountPercent(
  price: number | null | undefined,
  mrp: number | null | undefined,
): number | null {
  if (price == null || mrp == null) return null;
  if (!Number.isFinite(price) || !Number.isFinite(mrp)) return null;
  if (price <= 0 || mrp <= 0 || price >= mrp) return null;
  const percent = Math.round(((mrp - price) / mrp) * 100);
  return percent >= 1 ? percent : null;
}
