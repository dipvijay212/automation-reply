"use client";

import { Bar, BarChart, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { formatNumber } from "@/lib/utils/format";

import { ChartTooltip } from "./chart-tooltip";

export type RankingItem = { id: string; label: string; value: number };

const ROW_HEIGHT = 36;
const shorten = (text: string) => (text.length > 16 ? `${text.slice(0, 15).trimEnd()}…` : text);

/** Horizontal bars, one hue: the length is the message. The table follows it. */
export function RankingChart({
  items,
  name,
  label,
}: {
  items: RankingItem[];
  /** What a bar counts. */
  name: string;
  /** Accessible name. */
  label: string;
}) {
  const labels = new Map(items.map((item) => [item.id, item.label]));
  const longest = Math.max(...items.map((item) => shorten(item.label).length));
  return (
    <div style={{ height: items.length * ROW_HEIGHT + 8 }} role="group" aria-label={label}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={items} layout="vertical" margin={{ top: 4, right: 48, left: 0, bottom: 4 }}>
          <XAxis type="number" hide allowDecimals={false} domain={[0, "dataMax"]} />
          {/* By ID: two reels can have the same caption. */}
          <YAxis
            type="category"
            dataKey="id"
            width={Math.min(132, 24 + longest * 7)}
            interval={0}
            tickLine={false}
            axisLine={{ stroke: "var(--border-strong)" }}
            tick={{ fill: "var(--muted)", fontSize: 12 }}
            tickFormatter={(id: string) => shorten(labels.get(id) ?? "")}
          />
          <Tooltip
            content={({ active, payload }) => (
              <ChartTooltip
                active={active}
                payload={payload}
                label={(payload?.[0]?.payload as RankingItem | undefined)?.label}
              />
            )}
            cursor={{ fill: "var(--surface-muted)" }}
          />
          <Bar
            dataKey="value"
            name={name}
            fill="var(--brand)"
            barSize={18}
            radius={[0, 4, 4, 0]}
            isAnimationActive={false}
          >
            <LabelList
              dataKey="value"
              position="right"
              formatter={(value) => formatNumber(Number(value))}
              fill="var(--foreground)"
              fontSize={12}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
