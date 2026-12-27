import { CircleSlash, Download, MessageCircleCheck, MousePointerClick, Send } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { AnalyticsSkeleton } from "@/components/analytics/analytics-skeleton";
import { DateRangeFilter } from "@/components/analytics/date-range-filter";
import {
  ACCEPTED_SERIES,
  CLICK_SERIES,
  COMMENT_SERIES,
  FAILED_SERIES,
  SeriesSection,
} from "@/components/analytics/series-section";
import { TopProducts, TopReels } from "@/components/analytics/top-lists";
import { StatCard } from "@/components/dashboard/stat-card";
import { PageContainer } from "@/components/layout/page-container";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { parseDateRange, rangeHref, type DateRange } from "@/lib/analytics/date-range";
import { requireAdmin } from "@/lib/auth/dal";
import { routes } from "@/lib/constants/routes";
import { todayIst } from "@/lib/products/price-verification";
import { formatNumber, formatPercent } from "@/lib/utils/format";
import {
  analyticsParamsSchema,
  analyticsQuery,
  type AnalyticsParams,
} from "@/lib/validations/analytics";
import {
  getAnalyticsReport,
  getTopProducts,
  getTopReels,
  isCountingClicks,
} from "@/services/analytics.service";

export const metadata: Metadata = { title: "Analytics" };
export const instant = false;

export default async function AnalyticsPage({ searchParams }: PageProps<"/admin/analytics">) {
  await requireAdmin();
  await connection(); // The period depends on today's date.
  const query = await searchParams;
  const range = parseDateRange(query);
  const params = analyticsParamsSchema.parse(query);
  return (
    <PageContainer
      title="Analytics"
      description="Comments, automated replies and clicks on the public product page."
      actions={
        <a
          href={rangeHref(routes.api.exportAnalytics, range, {
            sort: analyticsQuery(params).sort,
          })}
          download
          className={buttonVariants({ variant: "secondary", size: "sm" })}
        >
          <Download className="size-4" aria-hidden />
          Export CSV
        </a>
      }
    >
      <DateRangeFilter
        path={routes.admin.analytics}
        range={range}
        today={todayIst()}
        query={{ sort: analyticsQuery(params).sort }}
      />
      {/* Not keyed: the previous numbers stay while the next ones load. */}
      <Suspense fallback={<AnalyticsSkeleton charts={4} />}>
        <Report range={range} />
      </Suspense>
      <Suspense fallback={<AnalyticsSkeleton cards={0} />}>
        <TopLists range={range} params={params} />
      </Suspense>
    </PageContainer>
  );
}

async function Report({ range }: { range: DateRange }) {
  const [{ points, totals, rates }, counting] = await Promise.all([
    getAnalyticsReport(range),
    isCountingClicks(),
  ]);
  const percent = (value: number | null) => (value === null ? null : formatPercent(value));
  const of = (part: number, whole: number, things: string) =>
    `${formatNumber(part)} of ${formatNumber(whole)} ${things}`;
  const settings = (
    <Link href={routes.admin.settings} className="font-medium underline">
      Settings
    </Link>
  );
  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard
          label="Keyword match rate"
          value={percent(rates.match)}
          icon={MessageCircleCheck}
          hint={
            rates.match === null
              ? "No comments received"
              : of(totals.commentsMatched, totals.commentsReceived, "comments")
          }
        />
        <StatCard
          label="API acceptance rate"
          value={percent(rates.acceptance)}
          icon={Send}
          hint={
            rates.acceptance === null
              ? "No private replies attempted"
              : of(totals.repliesAccepted, rates.finished, "private replies")
          }
        />
        <StatCard
          label="Failure rate"
          value={percent(rates.failure)}
          icon={CircleSlash}
          hint={
            rates.failure === null
              ? "No private replies attempted"
              : of(totals.repliesFailed, rates.finished, "private replies")
          }
        />
        <StatCard
          label="Click-through rate"
          value={percent(rates.clickThrough)}
          icon={MousePointerClick}
          hint={
            rates.clickThrough === null
              ? counting
                ? "No product page views"
                : "Click counting is off"
              : of(totals.productPageClicks, totals.productViews, "product page views")
          }
        />
      </div>
      <Alert title="What these numbers mean">
        Accepted means that Meta took the message. Meta doesn&apos;t tell us whether it was
        delivered or read.{" "}
        {totals.repliesUncertain > 0
          ? `${formatNumber(totals.repliesUncertain)} private ${totals.repliesUncertain === 1 ? "reply" : "replies"} got no clear answer and ${totals.repliesUncertain === 1 ? "counts" : "count"} as neither accepted nor failed. `
          : ""}
        Clicks on links in Instagram messages are not tracked.
      </Alert>
      <div className="grid gap-6 lg:grid-cols-2">
        <SeriesSection
          title="Comments over time"
          points={points}
          series={COMMENT_SERIES}
          empty={{
            title: "No comments in this period",
            description: "Comments on your posts appear here once Instagram sends them.",
          }}
        />
        <SeriesSection
          title="Accepted replies over time"
          description="Private replies that Meta accepted."
          points={points}
          series={ACCEPTED_SERIES}
          empty={{
            title: "No accepted replies in this period",
            description: "Private replies appear here once Meta accepts them.",
          }}
        />
        <SeriesSection
          title="Failed replies over time"
          description="Private replies that were not sent."
          points={points}
          series={FAILED_SERIES}
          empty={{
            title: "No failed replies in this period",
            description: "Replies that Meta refuses appear here. The reason is under Messages.",
          }}
        />
        <SeriesSection
          title="Product clicks over time"
          description="Shopping buttons on the public product page."
          points={points}
          series={CLICK_SERIES}
          empty={
            counting
              ? {
                  title: "No clicks in this period",
                  description: "Clicks on the shopping buttons of the public page appear here.",
                }
              : {
                  title: "Clicks are not counted",
                  description: (
                    <>You can switch this on in {settings} if your programs permit it.</>
                  ),
                }
          }
        />
      </div>
    </>
  );
}

async function TopLists({ range, params }: { range: DateRange; params: AnalyticsParams }) {
  const [products, reels] = await Promise.all([
    getTopProducts(range, params.sort, params.products),
    getTopReels(range, params.reels),
  ]);
  return (
    <div className="grid items-start gap-6 xl:grid-cols-2">
      <TopProducts list={products} range={range} params={params} />
      <TopReels list={reels} range={range} params={params} />
    </div>
  );
}
