"use client";

import { AlertTriangle, Bot } from "lucide-react";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Pagination } from "@/components/ui/pagination";
import { priceWarning } from "@/lib/affiliate-links/link-checks";
import { dmBlocker } from "@/lib/automations/checks";
import { automationListHref, automationStatus, reelLabel } from "@/lib/automations/form-state";
import { MATCH_MODE_LABELS, labelFor } from "@/lib/constants/domain";
import { routes } from "@/lib/constants/routes";
import {
  AUTOMATION_PAGE_SIZE,
  AUTOMATION_STATUS_LABELS,
  type AutomationListParams,
} from "@/lib/validations/automations";
import type { AutomationItem, AutomationList } from "@/services/automations.service";

import { AutomationActions } from "./automation-actions";
import { KeywordChips } from "./keyword-chips";

const STATUS_TONES = { active: "success", paused: "warning", archived: "neutral" } as const;

export function AutomationStatusBadge({
  automation,
}: {
  automation: Parameters<typeof automationStatus>[0];
}) {
  const status = automationStatus(automation);
  return <Badge tone={STATUS_TONES[status]}>{AUTOMATION_STATUS_LABELS[status]}</Badge>;
}

function rowWarnings({ reel, product, link }: AutomationItem): string[] {
  const price = priceWarning(product);
  const blocker = dmBlocker(link);
  return [
    ...(reel?.missing_since ? ["Post is no longer on Instagram"] : []),
    ...(product.archived_at ? ["Product is archived"] : []),
    ...(blocker ? [blocker] : []),
    ...(price ? [price] : []),
  ];
}

const textLink =
  "rounded-sm font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

const columns: DataTableColumn<AutomationItem>[] = [
  {
    id: "name",
    header: "Automation",
    cell: (row) => (
      <div className="flex max-w-64 min-w-40 flex-col gap-0.5">
        <Link href={routes.admin.automation(row.id)} className={textLink}>
          {row.name}
        </Link>
        <span className="truncate text-xs text-muted">
          {row.reel ? reelLabel(row.reel) : "All posts"}
        </span>
      </div>
    ),
  },
  {
    id: "product",
    header: "Product",
    cell: (row) => (
      <div className="flex min-w-32 flex-col gap-0.5">
        <Link href={routes.admin.product(row.product.id)} className={textLink}>
          {row.product.name}
        </Link>
        <span className="font-mono text-xs text-muted">{row.product.product_code}</span>
      </div>
    ),
  },
  {
    id: "keywords",
    header: "Keywords",
    cell: (row) => (
      <div className="flex min-w-32 flex-col gap-1">
        <KeywordChips keywords={row.trigger_keywords} />
        <span className="text-xs text-muted">{labelFor(MATCH_MODE_LABELS, row.match_mode)}</span>
      </div>
    ),
  },
  {
    id: "status",
    header: "Status",
    cell: (row) => <AutomationStatusBadge automation={row} />,
  },
  {
    id: "warnings",
    header: "Warnings",
    cell: (row) => {
      const warnings = rowWarnings(row);
      if (warnings.length === 0) return <span className="text-xs text-muted">None</span>;
      return (
        <ul className="flex min-w-48 flex-col gap-1 text-xs text-warning">
          {warnings.map((warning) => (
            <li key={warning} className="flex gap-1">
              <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden />
              {warning}
            </li>
          ))}
        </ul>
      );
    },
  },
  {
    id: "actions",
    header: <span className="sr-only">Actions</span>,
    align: "right",
    cell: (row) => <AutomationActions automation={row} compact />,
  },
];

export function AutomationResults({
  list,
  params,
}: {
  list: AutomationList;
  params: AutomationListParams;
}) {
  const filtered = Boolean(params.q || params.status || params.reel);
  return (
    <DataTable
      caption="Automations"
      columns={columns}
      rows={list.rows}
      getRowId={(row) => row.id}
      empty={{
        icon: Bot,
        title: filtered ? "No matching automations" : "No automations yet",
        description: filtered
          ? "Try a different search or filter."
          : "Pick a reel, a product and a keyword, and write the reply.",
        action: filtered ? (
          <Link
            href={routes.admin.automations}
            className={buttonVariants({ variant: "secondary" })}
          >
            Clear filters
          </Link>
        ) : (
          <Link href={routes.admin.automationNew} className={buttonVariants()}>
            Create automation
          </Link>
        ),
      }}
      footer={
        list.total > 0 ? (
          <Pagination
            page={list.page}
            pageCount={list.pageCount}
            total={list.total}
            pageSize={AUTOMATION_PAGE_SIZE}
            getPageHref={(page) => automationListHref(params, { page })}
          />
        ) : undefined
      }
    />
  );
}
