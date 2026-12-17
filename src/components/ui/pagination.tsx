"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { type ReactNode } from "react";

import { cn } from "@/lib/utils/cn";
import { formatNumber } from "@/lib/utils/format";

import { buttonVariants } from "./button";

/** Page numbers with ellipses: 1 … 4 5 6 … 20. */
export function getPageItems(page: number, pageCount: number, siblings = 1): (number | "gap")[] {
  const total = siblings * 2 + 5;
  if (pageCount <= total) return Array.from({ length: pageCount }, (_, i) => i + 1);

  const start = Math.max(2, page - siblings);
  const end = Math.min(pageCount - 1, page + siblings);
  const items: (number | "gap")[] = [1];
  if (start > 2) items.push("gap");
  for (let p = start; p <= end; p++) items.push(p);
  if (end < pageCount - 1) items.push("gap");
  items.push(pageCount);
  return items;
}

export type PaginationProps = {
  page: number;
  pageCount: number;
  /** Total rows, for the "Showing x–y of z" summary. */
  total?: number;
  pageSize?: number;
  /** Client-side paging. */
  onPageChange?: (page: number) => void;
  /** URL-based paging (preferred for server data); renders links. */
  getPageHref?: (page: number) => string;
  className?: string;
};

export function Pagination({
  page,
  pageCount,
  total,
  pageSize,
  onPageChange,
  getPageHref,
  className,
}: PaginationProps) {
  if (pageCount <= 1 && total === undefined) return null;

  const from = total && pageSize ? (page - 1) * pageSize + 1 : null;
  const to = total && pageSize ? Math.min(page * pageSize, total) : null;

  const control = (target: number, content: ReactNode, label: string, current = false) => {
    const disabled = target < 1 || target > pageCount;
    const classes = cn(
      buttonVariants({ variant: current ? "primary" : "ghost", size: "icon-sm" }),
      "min-w-8 px-2 tabular-nums",
    );
    if (getPageHref && !disabled && !current) {
      return (
        <Link href={getPageHref(target)} aria-label={label} className={classes}>
          {content}
        </Link>
      );
    }
    return (
      <button
        type="button"
        aria-label={label}
        aria-current={current ? "page" : undefined}
        disabled={disabled}
        onClick={() => !current && onPageChange?.(target)}
        className={classes}
      >
        {content}
      </button>
    );
  };

  return (
    <div
      className={cn(
        "flex flex-col items-center justify-between gap-3 text-sm sm:flex-row",
        className,
      )}
    >
      <p className="text-muted" aria-live="polite">
        {total !== undefined && from && to
          ? `Showing ${formatNumber(from)}–${formatNumber(to)} of ${formatNumber(total)}`
          : total === 0
            ? "No results"
            : `Page ${page} of ${Math.max(pageCount, 1)}`}
      </p>
      {pageCount > 1 ? (
        <nav aria-label="Pagination">
          <ul className="flex items-center gap-1">
            <li>
              {control(page - 1, <ChevronLeft className="size-4" aria-hidden />, "Previous page")}
            </li>
            {getPageItems(page, pageCount).map((item, index) => (
              <li key={item === "gap" ? `gap-${index}` : item} className="hidden sm:block">
                {item === "gap" ? (
                  <span className="px-1 text-muted" aria-hidden>
                    …
                  </span>
                ) : (
                  control(item, item, `Page ${item}`, item === page)
                )}
              </li>
            ))}
            <li className="px-2 text-muted tabular-nums sm:hidden">
              {page} / {pageCount}
            </li>
            <li>
              {control(page + 1, <ChevronRight className="size-4" aria-hidden />, "Next page")}
            </li>
          </ul>
        </nav>
      ) : null}
    </div>
  );
}
