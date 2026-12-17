import { Badge, type BadgeTone } from "./badge";

/**
 * Every status the app displays, mapped to a tone and label in one place.
 * Unknown values fall back to a neutral badge showing the raw value.
 */
const STATUS_MAP = {
  // Publishing
  draft: { tone: "neutral", label: "Draft" },
  published: { tone: "success", label: "Published" },
  archived: { tone: "neutral", label: "Archived" },
  // Products, links, automations
  active: { tone: "success", label: "Active" },
  inactive: { tone: "neutral", label: "Inactive" },
  enabled: { tone: "success", label: "Enabled" },
  disabled: { tone: "neutral", label: "Disabled" },
  paused: { tone: "warning", label: "Paused" },
  // Webhooks, queue and message logs
  received: { tone: "info", label: "Received" },
  processing: { tone: "info", label: "Processing" },
  processed: { tone: "success", label: "Processed" },
  ignored: { tone: "neutral", label: "Ignored" },
  cancelled: { tone: "neutral", label: "Cancelled" },
  queued: { tone: "info", label: "Queued" },
  sent: { tone: "success", label: "Sent" },
  failed: { tone: "danger", label: "Failed" },
  skipped: { tone: "neutral", label: "Skipped" },
  pending: { tone: "info", label: "Pending" },
  accepted: { tone: "success", label: "Accepted by Meta" },
  expired: { tone: "neutral", label: "Expired" },
  uncertain: { tone: "warning", label: "Uncertain" },
  // Integrations
  connected: { tone: "success", label: "Connected" },
  disconnected: { tone: "neutral", label: "Disconnected" },
  unverified: { tone: "warning", label: "Not verified" },
  error: { tone: "danger", label: "Error" },
  // Generic
  empty: { tone: "neutral", label: "No data" },
} as const satisfies Record<string, { tone: BadgeTone; label: string }>;

export type KnownStatus = keyof typeof STATUS_MAP;

export function StatusBadge({
  status,
  label,
  withDot = true,
  className,
}: {
  status: KnownStatus | (string & {});
  /** Override the default label. */
  label?: string;
  withDot?: boolean;
  className?: string;
}) {
  const meta = (STATUS_MAP as Record<string, { tone: BadgeTone; label: string }>)[status] ?? {
    tone: "neutral" as const,
    label: status,
  };

  return (
    <Badge tone={meta.tone} className={className}>
      {withDot ? <span className="size-1.5 rounded-full bg-current" aria-hidden /> : null}
      {label ?? meta.label}
    </Badge>
  );
}
