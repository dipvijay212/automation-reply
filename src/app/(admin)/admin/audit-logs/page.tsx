import type { Metadata } from "next";
import { Suspense } from "react";

import { AuditFilters, AuditResults } from "@/components/audit-logs/audit-results";
import { RefreshButton } from "@/components/instagram/workflow-buttons";
import { PageContainer } from "@/components/layout/page-container";
import { TableSkeleton } from "@/components/ui/skeleton";
import { requireAdmin } from "@/lib/auth/dal";
import {
  auditListHref,
  auditListParamsSchema,
  type AuditListParams,
} from "@/lib/validations/audit-logs";
import { listAuditLogs } from "@/services/audit-logs.service";

export const metadata: Metadata = { title: "Audit Logs" };
export const instant = false;

export default async function AuditLogsPage({ searchParams }: PageProps<"/admin/audit-logs">) {
  await requireAdmin();
  const params = auditListParamsSchema.parse(await searchParams);
  return (
    <PageContainer
      title="Audit Logs"
      description="Append-only trail of administrative changes, retries, reviews, exports, and data cleanups."
      actions={<RefreshButton label="Refresh" />}
    >
      <AuditFilters params={params} />
      <Suspense key={auditListHref(params)} fallback={<TableSkeleton rows={8} columns={5} />}>
        <Results params={params} />
      </Suspense>
    </PageContainer>
  );
}

async function Results({ params }: { params: AuditListParams }) {
  return <AuditResults list={await listAuditLogs(params)} params={params} />;
}

