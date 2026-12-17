import { ChartLine } from "lucide-react";
import { type ReactNode } from "react";

import { PageSection } from "@/components/layout/page-container";
import { EmptyState } from "@/components/ui/empty-state";
import { sumPoints, type SeriesPoint } from "@/lib/analytics/metrics";

import { SeriesChart, type Series } from "./series-chart";

/** A chart over time in its card, or an empty state when every value is 0. */
export function SeriesSection({
  title,
  description,
  points,
  series,
  empty,
}: {
  title: string;
  description?: ReactNode;
  points: SeriesPoint[];
  series: Series[];
  empty: { title: string; description: ReactNode };
}) {
  const totals = sumPoints(points);
  return (
    <PageSection title={title} description={description} className="min-w-0">
      {series.some(({ key }) => totals[key] > 0) ? (
        <SeriesChart points={points} series={series} label={title} />
      ) : (
        <EmptyState compact icon={ChartLine} {...empty} />
      )}
    </PageSection>
  );
}

/** The same colours for the same numbers everywhere. */
export const COMMENT_SERIES: Series[] = [
  { key: "commentsReceived", name: "Received", color: "var(--brand)" },
  { key: "commentsMatched", name: "Matched", color: "var(--accent-strong)" },
];
export const ACCEPTED_SERIES: Series[] = [
  { key: "repliesAccepted", name: "Accepted by Meta", color: "var(--brand)" },
];
export const FAILED_SERIES: Series[] = [
  { key: "repliesFailed", name: "Failed", color: "var(--danger)" },
];
export const CLICK_SERIES: Series[] = [{ key: "clicks", name: "Clicks", color: "var(--brand)" }];
