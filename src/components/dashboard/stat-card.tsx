import { type LucideIcon } from "lucide-react";

import { StatusBadge } from "@/components/ui/status-badge";
import { cn } from "@/lib/utils/cn";
import { formatPercent } from "@/lib/utils/format";

export function StatCard({
  label,
  value,
  icon: Icon,
  change,
  hint,
  className,
}: {
  label: string;
  /** Pre-formatted value, or null when no data exists yet. */
  value: string | null;
  icon?: LucideIcon;
  /** Ratio vs the previous period, e.g. 0.12 for +12%. */
  change?: number | null;
  hint?: string;
  className?: string;
}) {
  return (
    <div
      className={cn("flex flex-col gap-4 rounded-xl border bg-surface p-5 shadow-xs", className)}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium text-muted">{label}</p>
        {Icon ? (
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand max-sm:hidden">
            <Icon className="size-[18px]" aria-hidden />
          </span>
        ) : null}
      </div>
      <div className="flex items-end justify-between gap-2">
        {value === null ? (
          <>
            <p className="text-2xl font-semibold text-slate-300" aria-label="No data">
              —
            </p>
            <StatusBadge status="empty" />
          </>
        ) : (
          <p className="text-2xl font-semibold tracking-tight tabular-nums">{value}</p>
        )}
      </div>
      {change != null ? (
        <p className={cn("text-xs font-medium", change >= 0 ? "text-success" : "text-danger")}>
          {change >= 0 ? "+" : ""}
          {formatPercent(change)} vs previous period
        </p>
      ) : hint ? (
        <p className="text-xs text-muted">{hint}</p>
      ) : null}
    </div>
  );
}
