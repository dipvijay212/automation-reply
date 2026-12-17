"use client";

import { IndianRupee, Pencil, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Pagination } from "@/components/ui/pagination";
import { rangeHref, type DateRange } from "@/lib/analytics/date-range";
import { AFFILIATE_NETWORK_LABELS, EARNING_STATUS_LABELS, labelFor } from "@/lib/constants/domain";
import { routes } from "@/lib/constants/routes";
import { deleteEarningAction } from "@/lib/earnings/actions";
import { callAction } from "@/lib/utils/call-action";
import { formatCurrency, formatDate } from "@/lib/utils/format";
import { earningsQuery, type EarningsParams } from "@/lib/validations/earnings";
import type { Paginated } from "@/types/common";
import type { AffiliateEarning } from "@/types/domain";

import { EarningDialog } from "./earning-form";

const TONES: Record<string, BadgeTone> = {
  estimated: "neutral",
  pending: "warning",
  confirmed: "info",
  paid: "success",
};

export function EarningResults({
  list,
  range,
  params,
  today,
}: {
  list: Paginated<AffiliateEarning>;
  range: DateRange;
  params: EarningsParams;
  today: string;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<AffiliateEarning | null>(null);
  const [deleting, setDeleting] = useState<AffiliateEarning | null>(null);
  const [pending, startTransition] = useTransition();

  const remove = (id: string) =>
    startTransition(async () => {
      const result = await callAction(() => deleteEarningAction(id));
      setDeleting(null);
      if (result.ok) toast.success(result.message);
      else toast.error(result.error);
      router.refresh();
    });
  const describe = (row: AffiliateEarning) =>
    `${formatCurrency(row.amount)} from ${labelFor(AFFILIATE_NETWORK_LABELS, row.affiliate_network)}`;

  const columns: DataTableColumn<AffiliateEarning>[] = [
    {
      id: "date",
      header: "Date",
      cell: (row) => (
        <span className="whitespace-nowrap">{formatDate(`${row.earned_on}T12:00:00Z`)}</span>
      ),
    },
    {
      id: "amount",
      header: "Amount",
      align: "right",
      cell: (row) => (
        <span className="font-medium whitespace-nowrap tabular-nums">
          {formatCurrency(row.amount)}
        </span>
      ),
    },
    {
      id: "program",
      header: "Program",
      cell: (row) => labelFor(AFFILIATE_NETWORK_LABELS, row.affiliate_network),
    },
    {
      id: "status",
      header: "Status",
      cell: (row) => (
        <Badge tone={TONES[row.status]}>{labelFor(EARNING_STATUS_LABELS, row.status)}</Badge>
      ),
    },
    {
      id: "reference",
      header: "Reference and note",
      hideBelow: "md",
      cell: (row) => (
        <div className="max-w-72">
          <p className="truncate font-mono text-xs">{row.reference}</p>
          <p className="truncate text-xs text-muted">{row.note}</p>
        </div>
      ),
    },
    {
      id: "source",
      header: "Source",
      hideBelow: "lg",
      cell: (row) => (
        <span className="text-muted">{row.source === "import" ? "Imported" : "Entered"}</span>
      ),
    },
    {
      id: "actions",
      header: <span className="sr-only">Actions</span>,
      align: "right",
      cell: (row) => (
        <div className="flex justify-end gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Edit ${describe(row)}`}
            onClick={() => setEditing(row)}
          >
            <Pencil className="size-4" aria-hidden />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Delete ${describe(row)}`}
            onClick={() => setDeleting(row)}
          >
            <Trash2 className="size-4" aria-hidden />
          </Button>
        </div>
      ),
    },
  ];
  const filtered = params.status !== undefined || params.network !== undefined;

  return (
    <>
      <DataTable
        caption="Commission entries"
        columns={columns}
        rows={list.items}
        getRowId={(row) => row.id}
        empty={{
          icon: IndianRupee,
          title: filtered ? "No matching entries" : "No commissions in this period",
          description: filtered
            ? "Try other filters or a longer period."
            : "Add an entry or import a CSV file made from a program's report.",
        }}
        footer={
          list.total > 0 ? (
            <Pagination
              {...list}
              getPageHref={(page) =>
                rangeHref(routes.admin.earnings, range, earningsQuery({ ...params, page }))
              }
            />
          ) : null
        }
      />
      {editing ? (
        <EarningDialog
          key={editing.id}
          earning={editing}
          today={today}
          onClose={() => setEditing(null)}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        onConfirm={() => (deleting ? remove(deleting.id) : undefined)}
        title="Delete this entry?"
        description={deleting ? `${describe(deleting)}. This can't be undone.` : undefined}
        confirmLabel="Delete"
        tone="danger"
        loading={pending}
      />
    </>
  );
}
