"use client";

import { Eye, ScrollText } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Pagination } from "@/components/ui/pagination";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { AUDIT_ACTOR_TYPES } from "@/lib/constants/domain";
import { routes } from "@/lib/constants/routes";
import { formatDateTime } from "@/lib/utils/format";
import {
  AUDIT_PAGE_SIZE,
  AUDIT_TABLE_OPTIONS,
  auditListHref,
  type AuditListParams,
} from "@/lib/validations/audit-logs";
import type { AuditLogItem, AuditLogList } from "@/services/audit-logs.service";

export function AuditFilters({ params }: { params: AuditListParams }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const navigate = (next: Partial<AuditListParams>) =>
    startTransition(() =>
      router.replace(auditListHref({ ...params, ...next, page: 1 }), { scroll: false }),
    );

  const hasFilters = Boolean(params.q || params.table || params.actor || params.action);

  return (
    <div className="flex flex-wrap items-center gap-2.5" aria-busy={pending}>
      <SearchInput
        label="Search audit logs"
        placeholder="Search action, table or record ID…"
        value={params.q ?? ""}
        onSearch={(value) => navigate({ q: value || undefined })}
        className="w-full sm:w-64"
      />
      <Select
        aria-label="Table"
        className="w-44"
        value={params.table ?? ""}
        onChange={(e) =>
          navigate({ table: (e.target.value || undefined) as AuditListParams["table"] })
        }
      >
        <option value="">All targets</option>
        {AUDIT_TABLE_OPTIONS.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </Select>
      <Select
        aria-label="Actor"
        className="w-36"
        value={params.actor ?? ""}
        onChange={(e) =>
          navigate({ actor: (e.target.value || undefined) as AuditListParams["actor"] })
        }
      >
        <option value="">All actors</option>
        {AUDIT_ACTOR_TYPES.map((actor) => (
          <option key={actor} value={actor}>
            {actor}
          </option>
        ))}
      </Select>
      {hasFilters ? (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => router.replace(routes.admin.auditLogs, { scroll: false })}
        >
          Clear
        </Button>
      ) : null}
      {pending ? <Spinner className="size-4" label="Updating logs" /> : null}
    </div>
  );
}

export function AuditResults({ list, params }: { list: AuditLogList; params: AuditListParams }) {
  const [inspecting, setInspecting] = useState<AuditLogItem | null>(null);

  const columns: DataTableColumn<AuditLogItem>[] = [
    {
      id: "when",
      header: "Time",
      cell: (row) => <span className="whitespace-nowrap">{formatDateTime(row.created_at)}</span>,
    },
    {
      id: "actor",
      header: "Actor",
      cell: (row) => (
        <Badge tone={row.actor_type === "admin" ? "info" : "neutral"}>{row.actor_type}</Badge>
      ),
    },
    {
      id: "action",
      header: "Action",
      cell: (row) => <span className="font-mono text-xs">{row.action}</span>,
    },
    {
      id: "target",
      header: "Target",
      cell: (row) => (
        <div className="max-w-64 text-xs">
          <p className="font-medium">{row.table_name ?? "—"}</p>
          {row.record_id ? (
            <p className="truncate font-mono text-muted" title={row.record_id}>
              {row.record_id}
            </p>
          ) : null}
        </div>
      ),
    },
    {
      id: "actions",
      header: <span className="sr-only">Details</span>,
      align: "right",
      cell: (row) => (
        <Button variant="ghost" size="sm" onClick={() => setInspecting(row)}>
          <Eye className="size-4" aria-hidden />
          Details
        </Button>
      ),
    },
  ];

  const hasFilters = Boolean(params.q || params.table || params.actor || params.action);

  return (
    <>
      <DataTable
        caption="Audit logs"
        columns={columns}
        rows={list.rows}
        getRowId={(row) => String(row.id)}
        empty={{
          icon: ScrollText,
          title: hasFilters ? "No matching audit entries" : "No audit logs yet",
          description: hasFilters
            ? "Try another filter."
            : "Administrative changes and security-relevant actions are recorded here.",
        }}
        footer={
          list.total > 0 ? (
            <Pagination
              page={list.page}
              pageCount={list.pageCount}
              total={list.total}
              pageSize={AUDIT_PAGE_SIZE}
              getPageHref={(page) => auditListHref({ ...params, page })}
            />
          ) : undefined
        }
      />

      <Modal
        open={inspecting !== null}
        onClose={() => setInspecting(null)}
        title="Audit log entry"
        description="Append-only record. Sensitive credentials and customer identifiers are redacted."
        size="lg"
      >
        {inspecting ? (
          <div className="flex flex-col gap-4 text-xs">
            <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-[max-content_1fr]">
              <dt className="text-muted">Time</dt>
              <dd>{formatDateTime(inspecting.created_at)}</dd>
              <dt className="text-muted">Actor</dt>
              <dd>
                {inspecting.actor_type}
                {inspecting.actor_id ? ` (${inspecting.actor_id})` : ""}
              </dd>
              <dt className="text-muted">Action</dt>
              <dd className="font-mono">{inspecting.action}</dd>
              <dt className="text-muted">Target</dt>
              <dd className="font-mono">
                {inspecting.table_name ?? "—"}
                {inspecting.record_id ? ` · ${inspecting.record_id}` : ""}
              </dd>
            </dl>
            {inspecting.old_data ? (
              <div>
                <p className="mb-1 font-medium text-muted">Previous data</p>
                <pre className="max-h-60 overflow-auto rounded-lg bg-surface-muted p-3 break-all whitespace-pre-wrap">
                  {JSON.stringify(inspecting.old_data, null, 2)}
                </pre>
              </div>
            ) : null}
            {inspecting.new_data ? (
              <div>
                <p className="mb-1 font-medium text-muted">New data</p>
                <pre className="max-h-60 overflow-auto rounded-lg bg-surface-muted p-3 break-all whitespace-pre-wrap">
                  {JSON.stringify(inspecting.new_data, null, 2)}
                </pre>
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </>
  );
}
