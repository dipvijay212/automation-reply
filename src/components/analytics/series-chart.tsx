"use client";

import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import type { CountKey, SeriesPoint } from "@/lib/analytics/metrics";
import { formatCompactNumber, formatNumber } from "@/lib/utils/format";

import { ChartTooltip } from "./chart-tooltip";

export type Series = { key: CountKey; name: string; color: string };

const HEIGHT = 240;

/**
 * Counts over time: hours for one day, else days. Only for periods that have
 * something to show; callers render an empty state otherwise. The table holds
 * the same numbers for everyone who can't use the chart.
 */
export function SeriesChart({
  points,
  series,
  label,
}: {
  points: SeriesPoint[];
  series: Series[];
  /** Accessible name. */
  label: string;
}) {
  const past = points.filter((point) => series.some(({ key }) => point[key] !== null));
  return (
    <div className="flex flex-col gap-3">
      {series.length > 1 ? (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          {series.map(({ key, name, color }) => (
            <li key={key} className="flex items-center gap-1.5">
              <span className="h-0.5 w-4 rounded-full" style={{ background: color }} aria-hidden />
              {name}
            </li>
          ))}
        </ul>
      ) : null}
      <div style={{ height: HEIGHT }} role="group" aria-label={label}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={points} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis
              dataKey="label"
              tickLine={false}
              axisLine={{ stroke: "var(--border)" }}
              tick={{ fill: "var(--muted)", fontSize: 12 }}
              minTickGap={24}
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              allowDecimals={false}
              width={40}
              tick={{ fill: "var(--muted)", fontSize: 12 }}
              tickFormatter={(value: number) =>
                value < 10_000 ? formatNumber(value) : formatCompactNumber(value)
              }
            />
            <Tooltip content={<ChartTooltip />} cursor={{ stroke: "var(--border-strong)" }} />
            {series.map(({ key, name, color }) => (
              <Area
                key={key}
                type="linear"
                dataKey={key}
                name={name}
                stroke={color}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                fill={color}
                fillOpacity={0.1}
                // A single hour or day so far would otherwise be invisible.
                dot={past.length === 1 ? { r: 4, fill: color, fillOpacity: 1 } : false}
                activeDot={{ r: 4, stroke: "var(--surface)", strokeWidth: 2 }}
                isAnimationActive={false}
              />
            ))}
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer text-xs text-muted hover:text-foreground">
          Show as table
        </summary>
        <div className="mt-2 max-h-64 overflow-auto rounded-lg border">
          <table className="w-full text-sm tabular-nums">
            <caption className="sr-only">{label}</caption>
            <thead className="sticky top-0 bg-surface-muted text-xs text-muted">
              <tr>
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  {points.length === 24 ? "Hour" : "Day"}
                </th>
                {series.map(({ key, name }) => (
                  <th key={key} scope="col" className="px-3 py-2 text-right font-medium">
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {past.map((point) => (
                <tr key={point.bucket} className="border-t">
                  <th scope="row" className="px-3 py-1.5 text-left font-normal">
                    {point.label}
                  </th>
                  {series.map(({ key }) => (
                    <td key={key} className="px-3 py-1.5 text-right">
                      {formatNumber(point[key] ?? 0)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
