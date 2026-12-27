import { Badge } from "@/components/ui/badge";
import {
  SCHEDULED_REEL_STATUS_LABELS,
  type ScheduledReelStatus,
} from "@/lib/constants/domain";

const STATUS_TONE: Record<
  ScheduledReelStatus,
  "neutral" | "brand" | "success" | "warning" | "danger"
> = {
  uploading: "neutral",
  draft: "neutral",
  scheduled: "brand",
  creating_container: "brand",
  processing: "brand",
  publishing: "brand",
  published: "success",
  failed: "danger",
  unknown: "warning",
  cancelled: "neutral",
};

export function StudioStatusBadge({ status }: { status: string }) {
  const key = status as ScheduledReelStatus;
  return (
    <Badge tone={STATUS_TONE[key] ?? "neutral"}>
      {SCHEDULED_REEL_STATUS_LABELS[key] ?? status}
    </Badge>
  );
}

export function AutomationActivationBadge({
  requested,
  status,
}: {
  requested: boolean;
  status: string;
}) {
  if (!requested) return <span className="text-xs text-muted">Off</span>;
  if (status === "active") return <Badge tone="success">Active</Badge>;
  if (status === "failed_guard") return <Badge tone="warning">Needs review</Badge>;
  return <Badge tone="brand">Auto-enable</Badge>;
}

export function CloudinaryCleanupBadge({
  hasPublicId,
  deletedAt,
  deleteAfter,
}: {
  hasPublicId: boolean;
  deletedAt: string | null;
  deleteAfter: string | null;
}) {
  if (!hasPublicId) return <span className="text-xs text-muted">—</span>;
  if (deletedAt) return <Badge tone="neutral">Deleted</Badge>;
  if (deleteAfter) return <Badge tone="warning">Scheduled delete</Badge>;
  return <Badge tone="brand">Staged</Badge>;
}
