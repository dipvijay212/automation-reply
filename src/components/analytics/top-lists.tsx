"use client";

import { Clapperboard, ShoppingBag } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { PageSection } from "@/components/layout/page-container";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Pagination } from "@/components/ui/pagination";
import { Select } from "@/components/ui/select";
import { rangeHref, type DateRange } from "@/lib/analytics/date-range";
import { clickThrough } from "@/lib/analytics/metrics";
import { routes } from "@/lib/constants/routes";
import { formatDate, formatNumber, formatPercent } from "@/lib/utils/format";
import {
  analyticsQuery,
  type AnalyticsParams,
  type ProductSort,
} from "@/lib/validations/analytics";
import type { TopProduct, TopReel } from "@/services/analytics.service";
import type { Paginated } from "@/types/common";

import { RankingChart } from "./ranking-chart";

type ListProps<T> = { list: Paginated<T>; range: DateRange; params: AnalyticsParams };

const href = (range: DateRange, params: AnalyticsParams) =>
  rangeHref(routes.admin.analytics, range, analyticsQuery(params));

const number = (value: number) => <span className="tabular-nums">{formatNumber(value)}</span>;
const caption = (reel: TopReel) => reel.caption?.replace(/\s+/g, " ").trim() || "No caption";

export function TopReels({ list, range, params }: ListProps<TopReel>) {
  const columns: DataTableColumn<TopReel>[] = [
    {
      id: "reel",
      header: "Reel or post",
      cell: (reel) => (
        <div className="max-w-40 min-w-28 sm:max-w-56">
          {reel.permalink ? (
            <a
              href={reel.permalink}
              target="_blank"
              rel="noopener noreferrer"
              className="block truncate font-medium hover:underline"
            >
              {caption(reel)}
            </a>
          ) : (
            <span className="block truncate font-medium">{caption(reel)}</span>
          )}
          {reel.published_at ? (
            <span className="text-xs text-muted">{formatDate(reel.published_at)}</span>
          ) : null}
        </div>
      ),
    },
    { id: "matched", header: "Matched", align: "right", cell: (r) => number(r.comments_matched) },
    {
      id: "received",
      header: "Comments",
      align: "right",
      cell: (r) => number(r.comments_received),
    },
    {
      id: "replied",
      header: "Accepted replies",
      align: "right",
      hideBelow: "sm",
      cell: (r) => number(r.comments_replied),
    },
  ];
  const top = list.items.filter((reel) => reel.comments_matched > 0);
  return (
    <PageSection
      title="Top-performing reels"
      description="By comments that matched a keyword. Includes posts."
      className="min-w-0"
      contentClassName="flex flex-col gap-4"
    >
      {top.length > 0 ? (
        <RankingChart
          items={top.map((r) => ({ id: r.reel_id, label: caption(r), value: r.comments_matched }))}
          name="Matched comments"
          label="Matched comments per reel"
        />
      ) : null}
      <DataTable
        columns={columns}
        rows={list.items}
        getRowId={(reel) => reel.reel_id}
        caption="Reels with comments in this period"
        empty={{
          icon: Clapperboard,
          title: "No comments on synchronized reels",
          description: "Reels appear here once someone comments on them.",
        }}
        footer={
          list.total > 0 ? (
            <Pagination {...list} getPageHref={(page) => href(range, { ...params, reels: page })} />
          ) : null
        }
      />
    </PageSection>
  );
}

const SORT_LABELS: Record<ProductSort, string> = {
  replies: "Accepted replies",
  clicks: "Shop clicks",
};

export function TopProducts({ list, range, params }: ListProps<TopProduct>) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const replies: DataTableColumn<TopProduct> = {
    id: "replies",
    header: "Accepted replies",
    align: "right",
    cell: (p) => number(p.replies_accepted),
  };
  const clicks: DataTableColumn<TopProduct> = {
    id: "clicks",
    header: "Shop clicks",
    align: "right",
    cell: (p) => number(p.clicks),
  };
  const columns: DataTableColumn<TopProduct>[] = [
    {
      id: "product",
      header: "Product",
      cell: (product) => (
        <div className="max-w-40 min-w-28 sm:max-w-56">
          <Link
            href={routes.admin.product(product.product_id)}
            className="block truncate font-medium hover:underline"
          >
            {product.name}
          </Link>
          <span className="font-mono text-xs text-muted">{product.product_code}</span>
        </div>
      ),
    },
    // The ranked number comes first: phones show only the first columns.
    ...(params.sort === "clicks" ? [clicks, replies] : [replies, clicks]),
    {
      id: "failed",
      header: "Failed",
      align: "right",
      hideBelow: "sm",
      cell: (p) => number(p.replies_failed),
    },
    {
      id: "ctr",
      header: "Click-through",
      align: "right",
      hideBelow: "md",
      cell: (p) => {
        const rate = clickThrough({
          productViews: p.product_views,
          productPageClicks: p.product_page_clicks,
        });
        return rate === null ? (
          <span className="text-muted">
            <span aria-hidden>—</span>
            <span className="sr-only">No page views</span>
          </span>
        ) : (
          <span className="tabular-nums">{formatPercent(rate)}</span>
        );
      },
    },
  ];
  const value = (p: TopProduct) => (params.sort === "clicks" ? p.clicks : p.replies_accepted);
  const top = list.items.filter((product) => value(product) > 0);
  return (
    <PageSection
      title="Top-performing products"
      description="Replies that Meta accepted, and clicks on the public product page."
      className="min-w-0"
      contentClassName="flex flex-col gap-4"
      actions={
        <Select
          aria-label="Rank products by"
          className="w-44"
          aria-busy={pending}
          value={params.sort}
          onChange={(event) =>
            startTransition(() =>
              router.replace(
                href(range, {
                  ...params,
                  sort: event.target.value as ProductSort,
                  products: 1,
                }),
                { scroll: false },
              ),
            )
          }
          options={Object.entries(SORT_LABELS).map(([key, label]) => ({ value: key, label }))}
        />
      }
    >
      {top.length > 0 ? (
        <RankingChart
          items={top.map((p) => ({ id: p.product_id, label: p.product_code, value: value(p) }))}
          name={SORT_LABELS[params.sort]}
          label={`${SORT_LABELS[params.sort]} per product`}
        />
      ) : null}
      <DataTable
        columns={columns}
        rows={list.items}
        getRowId={(product) => product.product_id}
        caption="Products with replies or clicks in this period"
        empty={{
          icon: ShoppingBag,
          title: "No product activity",
          description: "Products appear here after a private reply or a shop click.",
        }}
        footer={
          list.total > 0 ? (
            <Pagination
              {...list}
              getPageHref={(page) => href(range, { ...params, products: page })}
            />
          ) : null
        }
      />
    </PageSection>
  );
}
