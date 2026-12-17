"use client";

import { ArrowDown, ArrowUp, ChevronsUpDown, type LucideIcon } from "lucide-react";
import { type Key, type ReactNode } from "react";

import { cn } from "@/lib/utils/cn";

import { EmptyState } from "./empty-state";
import { ErrorState } from "./error-state";
import { Skeleton } from "./skeleton";

export type SortDirection = "asc" | "desc";
export type SortState = { columnId: string; direction: SortDirection } | null;

export type DataTableColumn<T> = {
  id: string;
  header: ReactNode;
  /** Cell renderer. */
  cell: (row: T) => ReactNode;
  /** Enables the sort button; sorting itself is done by the caller. */
  sortable?: boolean;
  align?: "left" | "right" | "center";
  /** Hide below a breakpoint to keep tables readable on phones. */
  hideBelow?: "sm" | "md" | "lg";
  className?: string;
  headerClassName?: string;
};

export type DataTableProps<T> = {
  columns: DataTableColumn<T>[];
  rows: T[];
  getRowId: (row: T) => Key;
  /** Visually hidden caption describing the table (accessibility). */
  caption: string;
  loading?: boolean;
  loadingRows?: number;
  /** Error message; shows an error state instead of rows. */
  error?: string | null;
  onRetry?: () => void;
  /** Empty state content. */
  empty?: { icon?: LucideIcon; title: string; description?: ReactNode; action?: ReactNode };
  sort?: SortState;
  onSortChange?: (sort: SortState) => void;
  onRowClick?: (row: T) => void;
  /** Toolbar rendered above the table (search, filters...). */
  toolbar?: ReactNode;
  /** Footer rendered below the table (pagination). */
  footer?: ReactNode;
  className?: string;
};

const alignClass = { left: "text-left", right: "text-right", center: "text-center" } as const;
const hideClass = {
  sm: "hidden sm:table-cell",
  md: "hidden md:table-cell",
  lg: "hidden lg:table-cell",
} as const;

function nextSort(current: SortState, columnId: string): SortState {
  if (current?.columnId !== columnId) return { columnId, direction: "asc" };
  if (current.direction === "asc") return { columnId, direction: "desc" };
  return null;
}

/**
 * Presentational, generic table. Data fetching, sorting, filtering and
 * pagination are owned by the caller (usually via URL search params), so the
 * same component works for server- and client-side data.
 */
export function DataTable<T>({
  columns,
  rows,
  getRowId,
  caption,
  loading = false,
  loadingRows = 5,
  error,
  onRetry,
  empty = { title: "No results" },
  sort = null,
  onSortChange,
  onRowClick,
  toolbar,
  footer,
  className,
}: DataTableProps<T>) {
  const showEmpty = !loading && !error && rows.length === 0;

  return (
    <div className={cn("flex flex-col gap-4", className)}>
      {toolbar ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          {toolbar}
        </div>
      ) : null}

      <div className="overflow-hidden rounded-xl border bg-surface shadow-xs">
        {/* relative: else the visually hidden texts inside widen the page. */}
        <div className="relative overflow-x-auto">
          <table className="w-full border-collapse text-sm" aria-busy={loading || undefined}>
            <caption className="sr-only">{caption}</caption>
            <thead className="border-b bg-surface-muted/60">
              <tr>
                {columns.map((column) => {
                  const active = sort?.columnId === column.id ? sort.direction : null;
                  return (
                    <th
                      key={column.id}
                      scope="col"
                      aria-sort={
                        active === "asc"
                          ? "ascending"
                          : active === "desc"
                            ? "descending"
                            : undefined
                      }
                      className={cn(
                        "px-4 py-3 text-xs font-semibold tracking-wide whitespace-nowrap text-muted uppercase",
                        alignClass[column.align ?? "left"],
                        column.hideBelow && hideClass[column.hideBelow],
                        column.headerClassName,
                      )}
                    >
                      {column.sortable && onSortChange ? (
                        <button
                          type="button"
                          onClick={() => onSortChange(nextSort(sort, column.id))}
                          className="-mx-1 inline-flex cursor-pointer items-center gap-1 rounded px-1 uppercase hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        >
                          {column.header}
                          {active === "asc" ? (
                            <ArrowUp className="size-3.5" aria-hidden />
                          ) : active === "desc" ? (
                            <ArrowDown className="size-3.5" aria-hidden />
                          ) : (
                            <ChevronsUpDown className="size-3.5 opacity-50" aria-hidden />
                          )}
                        </button>
                      ) : (
                        column.header
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {loading
                ? Array.from({ length: loadingRows }, (_, i) => (
                    <tr key={`loading-${i}`} className="border-b last:border-b-0">
                      {columns.map((column) => (
                        <td
                          key={column.id}
                          className={cn(
                            "px-4 py-4",
                            column.hideBelow && hideClass[column.hideBelow],
                          )}
                        >
                          <Skeleton className="h-4 w-full max-w-40" />
                        </td>
                      ))}
                    </tr>
                  ))
                : rows.map((row) => (
                    <tr
                      key={getRowId(row)}
                      onClick={onRowClick ? () => onRowClick(row) : undefined}
                      className={cn(
                        "border-b transition-colors last:border-b-0 hover:bg-surface-muted/50",
                        onRowClick && "cursor-pointer",
                      )}
                    >
                      {columns.map((column) => (
                        <td
                          key={column.id}
                          className={cn(
                            "px-4 py-3 align-middle",
                            alignClass[column.align ?? "left"],
                            column.hideBelow && hideClass[column.hideBelow],
                            column.className,
                          )}
                        >
                          {column.cell(row)}
                        </td>
                      ))}
                    </tr>
                  ))}
            </tbody>
          </table>
        </div>

        {error && !loading ? (
          <ErrorState compact title="Could not load data" description={error} onRetry={onRetry} />
        ) : null}
        {showEmpty ? (
          <EmptyState
            compact
            icon={empty.icon}
            title={empty.title}
            description={empty.description}
            action={empty.action}
          />
        ) : null}
      </div>

      {footer}
    </div>
  );
}
