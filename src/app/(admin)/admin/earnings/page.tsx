import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { AnalyticsSkeleton } from "@/components/analytics/analytics-skeleton";
import { DateRangeFilter } from "@/components/analytics/date-range-filter";
import { EarningResults } from "@/components/earnings/earning-results";
import { EarningsFilters } from "@/components/earnings/earnings-filters";
import { AddEarningButton } from "@/components/earnings/earning-form";
import { ImportEarningsButton } from "@/components/earnings/import-earnings";
import { PageContainer } from "@/components/layout/page-container";
import { Alert } from "@/components/ui/alert";
import { TableSkeleton } from "@/components/ui/skeleton";
import { parseDateRange, type DateRange } from "@/lib/analytics/date-range";
import { requireAdmin } from "@/lib/auth/dal";
import { EARNING_STATUSES, EARNING_STATUS_LABELS } from "@/lib/constants/domain";
import { routes } from "@/lib/constants/routes";
import { todayIst } from "@/lib/products/price-verification";
import { formatCurrency } from "@/lib/utils/format";
import { earningsParamsSchema, type EarningsParams } from "@/lib/validations/earnings";
import { StatCard } from "@/components/dashboard/stat-card";
import { getEarningTotals, listEarnings } from "@/services/earnings.service";

export const metadata: Metadata = { title: "Earnings" };
export const instant = false;

export default async function EarningsPage({ searchParams }: PageProps<"/admin/earnings">) {
  await requireAdmin();
  await connection(); // The period depends on today's date.
  const query = await searchParams;
  const range = parseDateRange(query, "30d");
  const params = earningsParamsSchema.parse(query);
  const today = todayIst();
  return (
    <PageContainer
      title="Earnings"
      description="Commissions from your affiliate programs' own reports."
      actions={
        <>
          <ImportEarningsButton />
          <AddEarningButton today={today} />
        </>
      }
    >
      <Alert title="Only what you enter or import">
        No affiliate reporting API is connected. DealKhoj doesn&apos;t see orders, and never
        calculates commissions from comments or clicks.
      </Alert>
      <DateRangeFilter
        path={routes.admin.earnings}
        range={range}
        today={today}
        query={{ status: params.status, network: params.network }}
      >
        <EarningsFilters range={range} params={params} />
      </DateRangeFilter>
      {/* Not keyed: the previous numbers stay while the next ones load. */}
      <Suspense fallback={<AnalyticsSkeleton charts={0} />}>
        <Totals range={range} params={params} />
      </Suspense>
      <Suspense fallback={<TableSkeleton rows={8} columns={6} />}>
        <Results range={range} params={params} today={today} />
      </Suspense>
    </PageContainer>
  );
}

const HINTS = {
  estimated: "Not yet recorded by the program",
  pending: "Recorded, can still be cancelled",
  confirmed: "Approved, not yet paid out",
  paid: "Paid out to you",
} as const;

async function Totals({ range, params }: { range: DateRange; params: EarningsParams }) {
  const totals = await getEarningTotals(range, params.network);
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
      {EARNING_STATUSES.map((status) => {
        const total = totals[status];
        return (
          <StatCard
            key={status}
            label={`${EARNING_STATUS_LABELS[status]} commission`}
            value={total ? formatCurrency(total.amount) : null}
            hint={
              total
                ? `${HINTS[status]} · ${total.entries} ${total.entries === 1 ? "entry" : "entries"}`
                : HINTS[status]
            }
          />
        );
      })}
    </div>
  );
}

async function Results(props: { range: DateRange; params: EarningsParams; today: string }) {
  return <EarningResults list={await listEarnings(props.range, props.params)} {...props} />;
}
