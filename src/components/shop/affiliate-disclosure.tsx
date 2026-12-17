import { Info } from "lucide-react";

import type { PublishedProduct } from "@/lib/validations/shop";

/**
 * Shown above the products, before any shopping button. Amazon's Associates
 * agreement (section 10) requires its sentence word for word.
 */
export function AffiliateDisclosure({ products }: { products: PublishedProduct[] }) {
  const amazonAssociate = products.some((product) =>
    product.links.some((link) => link.network === "amazon_associates"),
  );
  return (
    <aside
      aria-label="Affiliate disclosure"
      className="flex gap-3 rounded-xl border border-accent/30 bg-accent-soft p-4 text-sm leading-6"
    >
      <Info className="mt-1 size-4 shrink-0 text-accent-strong" aria-hidden />
      <div className="space-y-1">
        <p>
          <strong className="font-semibold">Affiliate disclosure:</strong> the shopping buttons are
          affiliate links. We may earn a commission if you buy through them, at no extra cost to
          you.
          {amazonAssociate ? " As an Amazon Associate I earn from qualifying purchases." : null}
        </p>
        <p>
          <strong className="font-semibold">Prices and availability may change.</strong> Check both
          on the retailer&apos;s site. You buy from the retailer, not from us.
        </p>
      </div>
    </aside>
  );
}
