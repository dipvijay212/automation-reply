"use client";

import { AlertTriangle, Link2 } from "lucide-react";
import Link from "next/link";

import { RetailerBadge } from "@/components/products/retailer-badge";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Pagination } from "@/components/ui/pagination";
import { linkWarnings } from "@/lib/affiliate-links/link-checks";
import { NO_LINK_FILTERS, hasLinkFilters, linkListHref } from "@/lib/affiliate-links/list-params";
import {
  AFFILIATE_NETWORK_LABELS,
  LINK_VERIFICATION_LABELS,
  PROMOTION_CHANNEL_LABELS,
  labelFor,
} from "@/lib/constants/domain";
import { routes } from "@/lib/constants/routes";
import { formatDate } from "@/lib/utils/format";
import { LINK_PAGE_SIZE, type LinkListParams } from "@/lib/validations/affiliate-links";
import type { AffiliateLinkItem, AffiliateLinkList } from "@/services/affiliate-links.service";

import { LinkActions } from "./link-actions";

const VERIFICATION_TONES = { verified: "success", broken: "danger" } as const;

const productColumn: DataTableColumn<AffiliateLinkItem> = {
  id: "product",
  header: "Product",
  cell: (row) => (
    <div className="flex flex-col gap-0.5">
      <Link
        href={routes.admin.product(row.product_id)}
        className="rounded-sm font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        {row.product_name}
      </Link>
      <span className="font-mono text-xs text-muted">
        {row.product_code}
        {row.product_archived_at ? " · archived" : null}
      </span>
    </div>
  ),
};

const linkColumns: DataTableColumn<AffiliateLinkItem>[] = [
  {
    id: "retailer",
    header: "Retailer",
    cell: (row) => (
      <div className="flex flex-col items-start gap-1">
        <RetailerBadge retailer={row.retailer} />
        <span className="text-xs text-muted">
          {labelFor(AFFILIATE_NETWORK_LABELS, row.affiliate_network)}
        </span>
      </div>
    ),
  },
  {
    id: "commission",
    header: "Commission",
    cell: (row) =>
      row.commission_rate === null ? (
        <Badge tone="warning">Unknown</Badge>
      ) : (
        <span className="tabular-nums">{row.commission_rate}%</span>
      ),
  },
  {
    id: "channels",
    header: "Approved channels",
    cell: (row) =>
      row.allowed_channels.length === 0 ? (
        <Badge tone="warning">None</Badge>
      ) : (
        <span className="flex flex-wrap gap-1">
          {row.allowed_channels.map((channel) => (
            <Badge key={channel}>{labelFor(PROMOTION_CHANNEL_LABELS, channel)}</Badge>
          ))}
        </span>
      ),
  },
  {
    id: "status",
    header: "Status",
    cell: (row) => (
      <div className="flex flex-col items-start gap-1">
        <Badge tone={row.is_active ? "success" : "neutral"}>
          {row.is_active ? "Active" : "Inactive"}
        </Badge>
        <Badge
          tone={
            VERIFICATION_TONES[row.verification_status as keyof typeof VERIFICATION_TONES] ??
            "warning"
          }
        >
          {labelFor(LINK_VERIFICATION_LABELS, row.verification_status)}
        </Badge>
        {row.last_verified_at ? (
          <span className="text-xs text-muted">Checked {formatDate(row.last_verified_at)}</span>
        ) : null}
      </div>
    ),
  },
  {
    id: "warnings",
    header: "Warnings",
    cell: (row) => {
      const warnings = linkWarnings(row);
      if (warnings.length === 0) return <span className="text-xs text-muted">None</span>;
      return (
        <ul className="flex min-w-56 flex-col gap-1 text-xs text-warning">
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
    cell: (row) => <LinkActions link={row} />,
  },
];

const allColumns = [productColumn, ...linkColumns];

/** Links of one product, for the product details page. */
export function ProductLinksTable({ links }: { links: AffiliateLinkItem[] }) {
  return (
    <DataTable
      caption="Affiliate links for this product"
      columns={linkColumns}
      rows={links}
      getRowId={(row) => row.id}
      empty={{
        icon: Link2,
        title: "No affiliate links yet",
        description: "Without one, visitors have nowhere to buy this product.",
      }}
    />
  );
}

export function LinkResults({ list, params }: { list: AffiliateLinkList; params: LinkListParams }) {
  const filtered = hasLinkFilters(params);
  return (
    <DataTable
      caption="Affiliate links"
      columns={allColumns}
      rows={list.rows}
      getRowId={(row) => row.id}
      empty={{
        icon: Link2,
        title: filtered ? "No matching links" : "No affiliate links yet",
        description: filtered
          ? "Try a different search or filter."
          : "Generate a link on your affiliate platform, then add it here.",
        action: filtered ? (
          <Link
            href={linkListHref(params, { ...NO_LINK_FILTERS, page: 1 })}
            className={buttonVariants({ variant: "secondary" })}
          >
            Clear filters
          </Link>
        ) : (
          <Link href={routes.admin.affiliateLinkNew} className={buttonVariants()}>
            Add link
          </Link>
        ),
      }}
      footer={
        list.total > 0 ? (
          <Pagination
            page={list.page}
            pageCount={list.pageCount}
            total={list.total}
            pageSize={LINK_PAGE_SIZE}
            getPageHref={(page) => linkListHref(params, { page })}
          />
        ) : undefined
      }
    />
  );
}
