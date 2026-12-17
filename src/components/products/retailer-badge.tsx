import { Badge } from "@/components/ui/badge";
import { RETAILER_LABELS } from "@/lib/constants/domain";

/** Retailer name for a slug; unknown slugs are shown as-is. */
export function RetailerBadge({ retailer }: { retailer: string }) {
  const label = (RETAILER_LABELS as Record<string, string>)[retailer] ?? retailer;
  return <Badge tone="neutral">{label}</Badge>;
}
