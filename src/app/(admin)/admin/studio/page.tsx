import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Calendar, CheckCircle2, Clock, FileText, HardDrive, Upload } from "lucide-react";

import { StatCard } from "@/components/dashboard/stat-card";
import { InstagramNotConnected } from "@/components/instagram/instagram-not-connected";
import { PageContainer } from "@/components/layout/page-container";
import { StudioControls } from "@/components/studio/studio-controls";
import { StudioList } from "@/components/studio/studio-list";
import { StudioQuotaButton } from "@/components/studio/studio-quota-button";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { TableSkeleton } from "@/components/ui/skeleton";
import { requireAdmin } from "@/lib/auth/dal";
import { CONTENT_PUBLISH_PERMISSION } from "@/lib/constants/domain";
import { routes } from "@/lib/constants/routes";
import { studioListParamsSchema, type StudioListParams } from "@/lib/validations/studio";
import { getInstagramConnection } from "@/services/instagram.service";
import {
  getStudioSettings,
  getStudioSummary,
  listScheduledReels,
} from "@/services/studio.service";

export const metadata: Metadata = { title: "Content Studio" };
export const instant = false;

const TABS = [
  { id: "queue", label: "Queue & Drafts" },
  { id: "calendar", label: "Calendar" },
  { id: "cleanup", label: "Cleanup Queue" },
  { id: "published", label: "Published" },
  { id: "all", label: "All History" },
] as const;

export default async function ContentStudioPage({ searchParams }: PageProps<"/admin/studio">) {
  await requireAdmin();
  const params = studioListParamsSchema.parse(await searchParams);
  const { account, usable } = await getInstagramConnection();
  const [summary, settings] = await Promise.all([
    getStudioSummary(account),
    getStudioSettings(),
  ]);

  const stagingMb = (summary.stagingBytes / (1024 * 1024)).toFixed(1);

  return (
    <PageContainer
      title="Content Studio"
      description="Bulk upload Reel videos, schedule dates & times (IST), publish automatically, and auto-activate comment-to-DM automation."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <StudioQuotaButton disabled={!usable || !summary.canPublish} />
          <Link href={routes.admin.studioUpload} className={buttonVariants({ size: "sm" })}>
            <Upload className="size-4" aria-hidden />
            Bulk upload Reels
          </Link>
        </div>
      }
    >
      {!account ? (
        <InstagramNotConnected feature="Scheduling and publishing Reels" />
      ) : !summary.canPublish ? (
        <Alert tone="warning" title={`Missing ${CONTENT_PUBLISH_PERMISSION} permission`}>
          Reconnect Instagram on <Link href={routes.admin.instagram} className="underline">/admin/instagram</Link> using a System User token with <code>{CONTENT_PUBLISH_PERMISSION}</code> enabled.
        </Alert>
      ) : null}

      {!summary.cloudinaryConfigured ? (
        <Alert tone="danger" title="Cloudinary is not configured">
          Set <code>CLOUDINARY_CLOUD_NAME</code>, <code>CLOUDINARY_API_KEY</code>, and{" "}
          <code>CLOUDINARY_API_SECRET</code> to upload and publish Reels.
        </Alert>
      ) : null}

      {!settings.enabled ? (
        <Alert tone="warning" title="Automatic publishing is paused">
          Scheduled Reels stay safely queued and will resume when you click Resume below.
        </Alert>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <StudioControls settings={settings} draftCount={summary.draftCount} />
        <p className="text-xs text-muted">
          Slots: {settings.dailySlots.join(", ")} IST · Max {settings.maxDailyReels}/day · Retention{" "}
          {settings.retentionHours}h
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Scheduled / Processing"
          value={String(summary.queuedCount)}
          icon={Clock}
        />
        <StatCard
          label="Drafts"
          value={String(summary.draftCount)}
          icon={FileText}
        />
        <StatCard
          label="Published"
          value={String(summary.publishedCount)}
          icon={CheckCircle2}
        />
        <StatCard
          label="Cloudinary Staging"
          value={`${stagingMb} MB`}
          hint={`${summary.stagingVideos} video${summary.stagingVideos === 1 ? "" : "s"} awaiting cleanup`}
          icon={HardDrive}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
        <nav className="flex flex-wrap items-center gap-1" aria-label="Content Studio views">
          {TABS.map((tab) => {
            const active = params.tab === tab.id;
            const href =
              tab.id === "queue"
                ? routes.admin.studio
                : `${routes.admin.studio}?tab=${tab.id}`;
            return (
              <Link
                key={tab.id}
                href={href}
                className={buttonVariants({
                  variant: active ? "primary" : "ghost",
                  size: "sm",
                })}
              >
                {tab.id === "calendar" ? <Calendar className="size-4" aria-hidden /> : null}
                {tab.label}
                {tab.id === "cleanup" && summary.manualCleanupCount > 0
                  ? ` (${summary.manualCleanupCount})`
                  : ""}
              </Link>
            );
          })}
        </nav>
        {summary.failedCount > 0 ? (
          <Link
            href={`${routes.admin.studio}?tab=all&status=failed`}
            className="text-xs font-medium text-danger hover:underline"
          >
            {summary.failedCount} failed — review
          </Link>
        ) : null}
      </div>

      <Suspense
        key={`${params.tab}-${params.status ?? ""}-${params.q ?? ""}-${params.page}`}
        fallback={<TableSkeleton rows={6} columns={6} />}
      >
        <Results params={params} />
      </Suspense>
    </PageContainer>
  );
}

async function Results({ params }: { params: StudioListParams }) {
  const list = await listScheduledReels(params);
  return <StudioList {...list} params={params} />;
}
