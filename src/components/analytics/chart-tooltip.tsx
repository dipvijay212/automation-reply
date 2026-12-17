import { formatNumber } from "@/lib/utils/format";

type Entry = { dataKey?: unknown; name?: unknown; value?: unknown; color?: string };

/** Recharts passes the props. The value leads, the series name follows. */
export function ChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: readonly Entry[];
  label?: string | number;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="max-w-64 rounded-lg border bg-surface px-3 py-2 text-xs shadow-md">
      <p className="mb-1 text-muted">{label}</p>
      <ul className="space-y-0.5">
        {payload.map((entry) => (
          <li key={String(entry.dataKey)} className="flex items-center gap-2">
            <span
              className="h-0.5 w-3 shrink-0 rounded-full"
              style={{ background: entry.color }}
              aria-hidden
            />
            <span className="font-semibold tabular-nums">{formatNumber(Number(entry.value))}</span>
            <span className="text-muted">{String(entry.name)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
