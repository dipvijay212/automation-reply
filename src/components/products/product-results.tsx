"use client";

import { ImageIcon, ShoppingBag } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { DataTable, type DataTableColumn, type SortState } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Modal } from "@/components/ui/modal";
import { Pagination } from "@/components/ui/pagination";
import { buttonVariants } from "@/components/ui/button";
import { routes } from "@/lib/constants/routes";
import { hasActiveFilters, productListHref } from "@/lib/products/list-params";
import { cn } from "@/lib/utils/cn";
import { formatDate } from "@/lib/utils/format";
import {
  PRODUCT_PAGE_SIZE,
  type ProductListParams,
  type ProductSort,
} from "@/lib/validations/products";
import type { ProductList, ProductListItem } from "@/services/products.service";

import { PriceSummary } from "./price-summary";
import { ProductActionsMenu } from "./product-actions";
import { ProductStatusBadges } from "./product-status";
import { RetailerBadge } from "./retailer-badge";

// -----------------------------------------------------------------------------
// Thumbnail with a click-to-enlarge preview
// -----------------------------------------------------------------------------
export function ProductThumbnail({
  product,
  className,
}: {
  product: Pick<ProductListItem, "name" | "thumbnailUrl">;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  if (!product.thumbnailUrl) {
    return (
      <div
        className={cn(
          "flex items-center justify-center rounded-md border bg-surface-muted text-muted",
          className,
        )}
      >
        <ImageIcon className="size-1/3 max-h-8 max-w-8" aria-hidden />
        <span className="sr-only">No image</span>
      </div>
    );
  }
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Preview image of ${product.name}`}
        className={cn(
          "relative cursor-zoom-in overflow-hidden rounded-md border bg-surface-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          className,
        )}
      >
        <Image
          src={product.thumbnailUrl}
          alt=""
          fill
          unoptimized
          sizes="160px"
          className="object-contain"
        />
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={product.name} size="lg">
        <div className="relative aspect-square max-h-[70vh] w-full">
          <Image
            src={product.thumbnailUrl}
            alt={`Image of ${product.name}`}
            fill
            unoptimized
            sizes="80vw"
            className="object-contain"
          />
        </div>
      </Modal>
    </>
  );
}

function ProductNameLink({ product }: { product: ProductListItem }) {
  return (
    <Link
      href={routes.admin.product(product.id)}
      className="rounded-sm font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      {product.name}
    </Link>
  );
}

function Retailers({ retailers }: { retailers: string[] }) {
  if (retailers.length === 0) return <span className="text-xs text-muted">No links</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {retailers.map((r) => (
        <RetailerBadge key={r} retailer={r} />
      ))}
    </span>
  );
}

// -----------------------------------------------------------------------------
// Table
// -----------------------------------------------------------------------------
const columns: DataTableColumn<ProductListItem>[] = [
  {
    id: "image",
    header: <span className="sr-only">Image</span>,
    className: "w-16",
    cell: (row) => <ProductThumbnail product={row} className="size-12" />,
  },
  {
    id: "name",
    header: "Product",
    sortable: true,
    cell: (row) => (
      <div className="flex min-w-0 flex-col gap-0.5">
        <ProductNameLink product={row} />
        <span className="font-mono text-xs text-muted">{row.product_code}</span>
      </div>
    ),
  },
  {
    id: "category",
    header: "Category",
    hideBelow: "lg",
    cell: (row) => <span className="text-muted capitalize">{row.category ?? "—"}</span>,
  },
  {
    id: "retailers",
    header: "Retailers",
    hideBelow: "md",
    cell: (row) => <Retailers retailers={row.retailers} />,
  },
  {
    id: "price",
    header: "Price",
    sortable: true,
    cell: (row) => (
      <PriceSummary
        price={row.display_price}
        mrp={row.original_price}
        verifiedAt={row.price_last_verified_at}
        compact
      />
    ),
  },
  {
    id: "status",
    header: "Status",
    cell: (row) => <ProductStatusBadges product={row} />,
  },
  {
    id: "updated",
    header: "Updated",
    hideBelow: "lg",
    cell: (row) => <span className="text-muted">{formatDate(row.updated_at)}</span>,
  },
  {
    id: "actions",
    header: <span className="sr-only">Actions</span>,
    align: "right",
    cell: (row) => <ProductActionsMenu product={row} />,
  },
];

const HEADER_SORTS: Record<string, { asc: ProductSort; desc: ProductSort }> = {
  name: { asc: "name_asc", desc: "name_desc" },
  price: { asc: "price_asc", desc: "price_desc" },
};

function toSortState(sort: ProductSort): SortState {
  for (const [columnId, keys] of Object.entries(HEADER_SORTS)) {
    if (keys.asc === sort) return { columnId, direction: "asc" };
    if (keys.desc === sort) return { columnId, direction: "desc" };
  }
  return null;
}

function ProductTable({ list, params }: { list: ProductList; params: ProductListParams }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  return (
    <DataTable
      caption="Products"
      columns={columns}
      rows={list.rows}
      getRowId={(row) => row.id}
      sort={toSortState(params.sort)}
      onSortChange={(sort) =>
        startTransition(() =>
          router.replace(
            productListHref(params, {
              page: 1,
              sort: sort ? HEADER_SORTS[sort.columnId]![sort.direction] : "updated_desc",
            }),
            { scroll: false },
          ),
        )
      }
      footer={<ProductListPagination list={list} params={params} />}
    />
  );
}

// -----------------------------------------------------------------------------
// Grid
// -----------------------------------------------------------------------------
function ProductGrid({ list, params }: { list: ProductList; params: ProductListParams }) {
  return (
    <div className="flex flex-col gap-4">
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {list.rows.map((product) => (
          <li
            key={product.id}
            className={cn(
              "flex flex-col overflow-hidden rounded-xl border bg-surface shadow-xs",
              product.archived_at && "opacity-75",
            )}
          >
            <ProductThumbnail
              product={product}
              className="aspect-square w-full rounded-none border-0 border-b"
            />
            <div className="flex flex-1 flex-col gap-2 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <ProductNameLink product={product} />
                  <span className="font-mono text-xs text-muted">
                    {product.product_code}
                    {product.category ? (
                      <span className="capitalize"> · {product.category}</span>
                    ) : null}
                  </span>
                </div>
                <ProductActionsMenu product={product} />
              </div>
              <ProductStatusBadges product={product} />
              <PriceSummary
                price={product.display_price}
                mrp={product.original_price}
                verifiedAt={product.price_last_verified_at}
                compact
              />
              <div className="mt-auto pt-1">
                <Retailers retailers={product.retailers} />
              </div>
            </div>
          </li>
        ))}
      </ul>
      <div className="rounded-xl border bg-surface px-4 py-3">
        <ProductListPagination list={list} params={params} />
      </div>
    </div>
  );
}

function ProductListPagination({ list, params }: { list: ProductList; params: ProductListParams }) {
  return (
    <Pagination
      page={list.page}
      pageCount={list.pageCount}
      total={list.total}
      pageSize={PRODUCT_PAGE_SIZE}
      getPageHref={(page) => productListHref(params, { page })}
    />
  );
}

// -----------------------------------------------------------------------------
// Results
// -----------------------------------------------------------------------------
export function ProductResults({ list, params }: { list: ProductList; params: ProductListParams }) {
  if (list.rows.length === 0) {
    const filtered = hasActiveFilters(params);
    return (
      <EmptyState
        icon={ShoppingBag}
        title={filtered ? "No matching products" : "No products yet"}
        description={
          filtered
            ? "Try a different search or filter. Archived products only appear under the Archived status."
            : "Add your first product to start building the catalogue."
        }
        action={
          filtered ? (
            <Link
              href={productListHref(params, {
                q: undefined,
                category: undefined,
                status: undefined,
                retailer: undefined,
                min: undefined,
                max: undefined,
                page: 1,
              })}
              className={buttonVariants({ variant: "secondary" })}
            >
              Clear filters
            </Link>
          ) : (
            <Link href={routes.admin.productNew} className={buttonVariants()}>
              Add product
            </Link>
          )
        }
        className="rounded-xl border bg-surface"
      />
    );
  }
  return params.view === "grid" ? (
    <ProductGrid list={list} params={params} />
  ) : (
    <ProductTable list={list} params={params} />
  );
}
