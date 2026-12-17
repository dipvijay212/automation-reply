"use client";

import { Webhook } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Pagination } from "@/components/ui/pagination";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { StatusBadge } from "@/components/ui/status-badge";
import { WEBHOOK_EVENT_STATUSES, labelFor } from "@/lib/constants/domain";
import { formatDateTime } from "@/lib/utils/format";
import {
  WEBHOOK_FIELD_LABELS,
  WEBHOOK_PAGE_SIZE,
  webhookListHref,
  type WebhookListParams,
} from "@/lib/validations/webhook-events";
import type { WebhookEventItem, WebhookEventList } from "@/services/webhook-events.service";
import type { Json } from "@/types/database";

const get = (value: Json | undefined, key: string): Json | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? value[key] : undefined;
const text = (value: Json | undefined) => (typeof value === "string" && value ? value : null);

function summary(event: WebhookEventItem) {
  const value = get(event.payload, "value");
  const username = text(get(get(value, "from"), "username"));
  return {
    from: username ? `@${username}` : null,
    content: text(get(value, "text")) ?? text(get(value, "title")),
  };
}

export function EventFilters({ params }: { params: WebhookListParams }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const navigate = (key: "status" | "field", value: string) =>
    startTransition(() =>
      router.replace(webhookListHref(params, { page: 1, [key]: value || undefined }), {
        scroll: false,
      }),
    );
  return (
    <div className="flex flex-wrap items-center gap-3" aria-busy={pending}>
      <Select
        aria-label="Status"
        className="w-44"
        value={params.status ?? ""}
        onChange={(e) => navigate("status", e.target.value)}
      >
        <option value="">All statuses</option>
        {WEBHOOK_EVENT_STATUSES.map((status) => (
          <option key={status} value={status}>
            {status.charAt(0).toUpperCase() + status.slice(1)}
          </option>
        ))}
      </Select>
      <Select
        aria-label="Type"
        className="w-44"
        value={params.field ?? ""}
        onChange={(e) => navigate("field", e.target.value)}
      >
        <option value="">All types</option>
        {Object.entries(WEBHOOK_FIELD_LABELS).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </Select>
      {pending ? <Spinner className="size-4" label="Updating results" /> : null}
    </div>
  );
}

export function EventResults({
  list,
  params,
}: {
  list: WebhookEventList;
  params: WebhookListParams;
}) {
  const [open, setOpen] = useState<WebhookEventItem | null>(null);
  const columns: DataTableColumn<WebhookEventItem>[] = [
    {
      id: "received",
      header: "Received",
      cell: (row) => <span className="whitespace-nowrap">{formatDateTime(row.received_at)}</span>,
    },
    {
      id: "type",
      header: "Type",
      cell: (row) => labelFor(WEBHOOK_FIELD_LABELS, row.field ?? "Unknown"),
    },
    {
      id: "content",
      header: "Content",
      cell: (row) => {
        const { from, content } = summary(row);
        return (
          <div className="max-w-80 min-w-40">
            {from ? <p className="text-xs text-muted">{from}</p> : null}
            <p className="line-clamp-2 break-words">
              {content ?? <span className="text-muted">Not stored</span>}
            </p>
          </div>
        );
      },
    },
    {
      id: "status",
      header: "Status",
      cell: (row) => (
        <div className="flex max-w-64 flex-col items-start gap-1">
          <StatusBadge status={row.status} />
          {row.last_error ? <span className="text-xs text-muted">{row.last_error}</span> : null}
        </div>
      ),
    },
    {
      id: "actions",
      header: <span className="sr-only">Actions</span>,
      align: "right",
      cell: (row) => (
        <Button variant="ghost" size="sm" onClick={() => setOpen(row)}>
          Details
        </Button>
      ),
    },
  ];

  const facts: [string, string | null][] = open
    ? [
        ["Happened", open.occurred_at && formatDateTime(open.occurred_at)],
        ["Received", formatDateTime(open.received_at)],
        ["Deliveries", `${open.delivery_count}, last ${formatDateTime(open.last_delivered_at)}`],
        ["Attempts to handle it", String(open.attempts)],
        ["Processed", open.processed_at && formatDateTime(open.processed_at)],
        ["Note", open.last_error],
      ]
    : [];

  return (
    <>
      <DataTable
        caption="Webhook events"
        columns={columns}
        rows={list.rows}
        getRowId={(row) => row.id}
        empty={{
          icon: Webhook,
          title: params.status || params.field ? "No matching events" : "No events yet",
          description:
            params.status || params.field
              ? "Try another filter."
              : "Comments and messages appear here when Meta delivers them.",
        }}
        footer={
          list.total > 0 ? (
            <Pagination
              page={list.page}
              pageCount={list.pageCount}
              total={list.total}
              pageSize={WEBHOOK_PAGE_SIZE}
              getPageHref={(page) => webhookListHref(params, { page })}
            />
          ) : undefined
        }
      />
      <Modal
        open={open !== null}
        onClose={() => setOpen(null)}
        title="Webhook event"
        description="Sanitized event details (customer identifiers and secrets are masked)."
        size="lg"
      >
        {open ? (
          <div className="flex flex-col gap-4 text-sm">
            <StatusBadge status={open.status} className="self-start" />
            <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-[max-content_1fr]">
              {facts.map(([term, value]) =>
                value ? (
                  <div key={term} className="contents">
                    <dt className="text-muted">{term}</dt>
                    <dd className="break-words">{value}</dd>
                  </div>
                ) : null,
              )}
            </dl>
            <pre className="rounded-lg bg-surface-muted p-3 text-xs break-all whitespace-pre-wrap">
              {JSON.stringify(open.payload, null, 2)}
            </pre>
          </div>
        ) : null}
      </Modal>
    </>
  );
}
