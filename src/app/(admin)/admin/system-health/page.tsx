import { AlertTriangle, CheckCircle2, Clock, Hourglass, ShieldAlert } from "lucide-react";
import type { Metadata } from "next";

import { StatCard } from "@/components/dashboard/stat-card";
import { HealthStatusList } from "@/components/dashboard/health-status-list";
import { RefreshButton } from "@/components/instagram/workflow-buttons";
import { PageContainer } from "@/components/layout/page-container";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireAdmin } from "@/lib/auth/dal";
import { formatDateTime, formatNumber } from "@/lib/utils/format";
import { getSystemHealthReport } from "@/services/system-health.service";

export const metadata: Metadata = { title: "System Health" };
export const instant = false;

export default async function SystemHealthPage() {
  await requireAdmin();
  const { checks, metrics } = await getSystemHealthReport();
  const problems = checks.filter((check) => check.state === "error").length;
  const warnings = checks.filter((check) => check.state === "warning").length;

  return (
    <PageContainer
      title="System Health"
      description="Live checks across the database, webhook receiver, message queue, Cron jobs, Instagram token, Edge Functions, storage usage, and rate limits."
      actions={<RefreshButton label="Re-run checks" />}
    >
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <StatCard
          label="Pending jobs"
          value={formatNumber(metrics.pendingJobs + metrics.processingJobs)}
          icon={Hourglass}
          hint={`${formatNumber(metrics.pendingJobs)} pending · ${formatNumber(metrics.processingJobs)} processing`}
        />
        <StatCard
          label="Failed jobs"
          value={formatNumber(metrics.failedJobs)}
          icon={AlertTriangle}
          hint={`${formatNumber(metrics.failedJobs24h)} failed in last 24h · ${formatNumber(metrics.uncertainJobs)} uncertain`}
        />
        <StatCard
          label="Last worker success"
          value={metrics.lastWorkerSuccessAt ? formatDateTime(metrics.lastWorkerSuccessAt) : "None yet"}
          icon={CheckCircle2}
          hint="Most recent Meta-accepted reply"
        />
        <StatCard
          label="Rate-limit status"
          value={
            metrics.rateLimitPausedUntil
              ? `Paused until ${formatDateTime(metrics.rateLimitPausedUntil)}`
              : metrics.lastRateLimitAt
                ? "Clear now"
                : "No limits hit"
          }
          icon={metrics.rateLimitPausedUntil ? ShieldAlert : Clock}
          hint={
            metrics.lastRateLimitAt
              ? `Last rate limit: ${formatDateTime(metrics.lastRateLimitAt)}`
              : "No Meta rate limit events recorded"
          }
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Live checks</CardTitle>
          <CardDescription>
            {problems === 0 && warnings === 0
              ? "All live checks passed."
              : `${problems} error${problems === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"} found.`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <HealthStatusList checks={checks} />
        </CardContent>
      </Card>
    </PageContainer>
  );
}
