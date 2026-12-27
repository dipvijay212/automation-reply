import {
  ArrowRight,
  Bot,
  Camera,
  CheckCircle2,
  Circle,
  Clapperboard,
  Globe,
  Hourglass,
  MessageCircle,
  MessageCircleCheck,
  MousePointerClick,
  Send,
  ShoppingBag,
  TriangleAlert,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { AnalyticsSkeleton } from "@/components/analytics/analytics-skeleton";
import { DateRangeFilter } from "@/components/analytics/date-range-filter";
import {
  ACCEPTED_SERIES,
  COMMENT_SERIES,
  SeriesSection,
} from "@/components/analytics/series-section";
import { StatCard } from "@/components/dashboard/stat-card";
import { PageContainer, PageSection } from "@/components/layout/page-container";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { parseDateRange, rangeHref, type DateRange } from "@/lib/analytics/date-range";
import { requireAdmin } from "@/lib/auth/dal";
import { routes } from "@/lib/constants/routes";
import { CONNECTION_STATES } from "@/lib/instagram/connection-state";
import { todayIst } from "@/lib/products/price-verification";
import { cn } from "@/lib/utils/cn";
import { formatNumber } from "@/lib/utils/format";
import {
  getAnalyticsReport,
  getAnalyticsSnapshot,
  isCountingClicks,
} from "@/services/analytics.service";
import { getInstagramConnection } from "@/services/instagram.service";
import { getSetupChecklist } from "@/services/setup-checklist.service";

export const metadata: Metadata = { title: "Dashboard" };
export const instant = false;

export default async function DashboardPage({ searchParams }: PageProps<"/admin/dashboard">) {
  await requireAdmin();
  await connection(); // The period depends on today's date.
  const range = parseDateRange(await searchParams);
  return (
    <PageContainer
      title="Dashboard"
      description="Your products, Instagram automations and public page."
    >
      <Suspense fallback={<AnalyticsSkeleton cards={6} charts={0} />}>
        <Snapshot />
      </Suspense>
      <section aria-labelledby="activity" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="activity" className="text-lg font-semibold">
            Activity
          </h2>
          <Link
            href={rangeHref(routes.admin.analytics, range)}
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            Full analytics
            <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
        <DateRangeFilter path={routes.admin.dashboard} range={range} today={todayIst()} />
        {/* Not keyed: the previous numbers stay while the next ones load. */}
        <Suspense fallback={<AnalyticsSkeleton cards={5} />}>
          <Activity range={range} />
        </Suspense>
      </section>
      <Suspense fallback={<AnalyticsSkeleton cards={0} charts={2} />}>
        <Setup />
      </Suspense>
    </PageContainer>
  );
}

async function Snapshot() {
  const now = await getAnalyticsSnapshot();
  return (
    <section aria-labelledby="now" className="flex flex-col gap-4">
      <h2 id="now" className="text-lg font-semibold">
        Right now
      </h2>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
        <StatCard
          label="Total products"
          value={formatNumber(now.products)}
          icon={ShoppingBag}
          hint={
            now.archived_products > 0
              ? `Plus ${formatNumber(now.archived_products)} archived`
              : "Drafts included"
          }
        />
        <StatCard
          label="Published products"
          value={formatNumber(now.published_products)}
          icon={Globe}
          hint="Active and published"
        />
        <StatCard
          label="Connected Instagram accounts"
          value={formatNumber(now.instagram_accounts)}
          icon={Camera}
        />
        <StatCard
          label="Synchronized reels"
          value={formatNumber(now.reels)}
          icon={Clapperboard}
          hint="Other post types not counted"
        />
        <StatCard
          label="Active automations"
          value={formatNumber(now.active_automations)}
          icon={Bot}
          hint={
            now.automations_on
              ? "Automations are switched on"
              : "The main switch is off: no replies"
          }
        />
        <StatCard
          label="Pending messages"
          value={formatNumber(now.pending_messages)}
          icon={Hourglass}
          hint={
            now.uncertain_messages > 0
              ? `${formatNumber(now.uncertain_messages)} more need your review`
              : "Waiting to be sent"
          }
        />
      </div>
    </section>
  );
}

async function Activity({ range }: { range: DateRange }) {
  const [{ points, totals }, counting] = await Promise.all([
    getAnalyticsReport(range),
    isCountingClicks(),
  ]);
  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-5">
        <StatCard
          label="Received comments"
          value={formatNumber(totals.commentsReceived)}
          icon={MessageCircle}
          hint="Your own comments not counted"
        />
        <StatCard
          label="Matched comments"
          value={formatNumber(totals.commentsMatched)}
          icon={MessageCircleCheck}
          hint="Contained an automation keyword"
        />
        <StatCard
          label="Accepted private replies"
          value={formatNumber(totals.repliesAccepted)}
          icon={Send}
          hint="Accepted by Meta, not proof of delivery"
        />
        <StatCard
          label="Failed replies"
          value={formatNumber(totals.repliesFailed)}
          icon={TriangleAlert}
          hint={
            totals.repliesUncertain > 0
              ? `${formatNumber(totals.repliesUncertain)} more without a clear answer`
              : "Private replies that were not sent"
          }
        />
        <StatCard
          label="Tracked product clicks"
          value={counting || totals.clicks > 0 ? formatNumber(totals.clicks) : null}
          icon={MousePointerClick}
          hint={counting ? "Public product page only" : "Click counting is off (Settings)"}
        />
      </div>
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
          description="Accepted by Meta. Not proof of delivery."
          points={points}
          series={ACCEPTED_SERIES}
          empty={{
            title: "No accepted replies in this period",
            description: "Private replies appear here once Meta accepts them.",
          }}
        />
      </div>
    </>
  );
}

async function Setup() {
  const instagram = await getInstagramConnection();
  const status = CONNECTION_STATES[instagram.state];
  const steps = getSetupChecklist(instagram);
  const completed = steps.filter((step) => step.done).length;
  return (
    <div className="grid items-start gap-6 lg:grid-cols-3">
      <PageSection
        title="Setup checklist"
        description={`${completed} of ${steps.length} configured`}
        className="lg:col-span-2"
        contentClassName="p-0"
      >
        <div
          className="h-1.5 bg-surface-muted"
          role="progressbar"
          aria-label="Setup progress"
          aria-valuemin={0}
          aria-valuemax={steps.length}
          aria-valuenow={completed}
        >
          <div
            className="h-full bg-brand transition-[width]"
            style={{ width: `${(completed / steps.length) * 100}%` }}
          />
        </div>
        <ul className="divide-y">
          {steps.map((step) => (
            <li key={step.id}>
              <Link
                href={step.href}
                className="flex items-center gap-3 px-5 py-3.5 transition-colors hover:bg-surface-muted/60 focus-visible:bg-surface-muted focus-visible:outline-none"
              >
                {step.done ? (
                  <CheckCircle2 className="size-5 shrink-0 text-success" aria-hidden />
                ) : (
                  <Circle className="size-5 shrink-0 text-slate-300" aria-hidden />
                )}
                <span className="min-w-0 flex-1">
                  <span
                    className={cn(
                      "block text-sm font-medium",
                      step.done && "text-muted line-through",
                    )}
                  >
                    {step.label}
                  </span>
                  <span className="block text-xs text-muted">{step.description}</span>
                </span>
                <span className="sr-only">{step.done ? "Configured" : "Not configured"}</span>
                <ArrowRight className="size-4 shrink-0 text-muted" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      </PageSection>

      <PageSection title="Instagram" actions={<Badge tone={status.tone}>{status.label}</Badge>}>
        <div className="flex flex-col gap-4">
          <p className="text-sm text-muted">
            {instagram.account ? `@${instagram.account.username}. ` : ""}
            {status.hint}
          </p>
          <Link
            href={routes.admin.instagram}
            className={buttonVariants({ variant: "secondary", size: "sm", className: "w-fit" })}
          >
            Instagram settings
            <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
      </PageSection>
    </div>
  );
}
