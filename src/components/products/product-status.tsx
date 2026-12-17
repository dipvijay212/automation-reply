import { Archive, Globe, Star } from "lucide-react";

import { Badge } from "@/components/ui/badge";

type Flags = {
  is_active: boolean;
  is_published: boolean;
  is_public: boolean;
  is_featured: boolean;
  archived_at: string | null;
};

/**
 * Status badges. "Live" only when the product is actually public (active,
 * published, not archived); a published but inactive product is not live.
 */
export function ProductStatusBadges({ product }: { product: Flags }) {
  if (product.archived_at) {
    return (
      <Badge tone="neutral">
        <Archive className="size-3" aria-hidden />
        Archived
      </Badge>
    );
  }
  return (
    <span className="flex flex-wrap gap-1.5">
      {product.is_public ? (
        <Badge tone="success">
          <Globe className="size-3" aria-hidden />
          Live
        </Badge>
      ) : (
        <>
          <Badge tone={product.is_active ? "info" : "neutral"}>
            {product.is_active ? "Active" : "Inactive"}
          </Badge>
          {product.is_published ? null : <Badge tone="neutral">Not published</Badge>}
        </>
      )}
      {product.is_featured ? (
        <Badge tone="accent">
          <Star className="size-3" aria-hidden />
          Featured
        </Badge>
      ) : null}
    </span>
  );
}

/** One-line explanation of what visitors see, for forms and details. */
export function visibilitySummary(product: Omit<Flags, "is_public" | "is_featured">): string {
  if (product.archived_at)
    return "Archived: hidden from the public page. Restore it to publish again.";
  if (product.is_active && product.is_published) return "Live: shown on the public page.";
  if (product.is_published) return "Published but inactive: not shown until you make it active.";
  if (product.is_active) return "Active but not published: not shown on the public page.";
  return "Inactive and not published: not shown on the public page.";
}
