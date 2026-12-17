"use client";

import { LayoutGrid, List } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition, type KeyboardEvent } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { RETAILERS, RETAILER_LABELS } from "@/lib/constants/domain";
import { hasActiveFilters, productListHref } from "@/lib/products/list-params";
import { cn } from "@/lib/utils/cn";
import {
  PRODUCT_SORTS,
  PRODUCT_SORT_LABELS,
  PRODUCT_STATUS_FILTERS,
  PRODUCT_STATUS_FILTER_LABELS,
  type ProductListParams,
} from "@/lib/validations/products";

/**
 * Search, filters, sorting and view switch. Everything lives in the URL, so
 * results are rendered on the server and links/back button keep the state.
 */
export function ProductListToolbar({
  params,
  categories,
}: {
  params: ProductListParams;
  categories: string[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const ids = {
    category: useId(),
    status: useId(),
    retailer: useId(),
    sort: useId(),
    min: useId(),
    max: useId(),
  };

  const [min, setMin] = useState(params.min?.toString() ?? "");
  const [max, setMax] = useState(params.max?.toString() ?? "");
  const [lastParams, setLastParams] = useState(params);
  if (lastParams !== params) {
    // Adopt values from navigation (e.g. "Clear filters").
    setLastParams(params);
    setMin(params.min?.toString() ?? "");
    setMax(params.max?.toString() ?? "");
  }

  const navigate = (overrides: Partial<ProductListParams>) =>
    startTransition(() => {
      router.replace(productListHref(params, { page: 1, ...overrides }), { scroll: false });
    });

  const parsePrice = (text: string) => {
    const value = Number(text);
    return text.trim() === "" || !Number.isFinite(value) || value < 0 ? undefined : value;
  };
  const applyPrices = () => {
    const nextMin = parsePrice(min);
    const nextMax = parsePrice(max);
    if (nextMin !== params.min || nextMax !== params.max) navigate({ min: nextMin, max: nextMax });
  };
  const onPriceKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") applyPrices();
  };

  const retailerOptions = [
    ...RETAILERS.map((r) => ({ value: r, label: RETAILER_LABELS[r] })),
    ...(params.retailer && !(RETAILERS as readonly string[]).includes(params.retailer)
      ? [{ value: params.retailer, label: params.retailer }]
      : []),
  ];
  const priceInvalid =
    params.min !== undefined && params.max !== undefined && params.min > params.max;

  return (
    <div
      className="flex flex-col gap-3 rounded-xl border bg-surface p-4 shadow-xs"
      aria-busy={pending}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <SearchInput
          label="Search products"
          placeholder="Search by name or product code…"
          value={params.q ?? ""}
          onSearch={(q) => navigate({ q: q || undefined })}
          className="sm:flex-1"
        />
        <div className="flex items-center gap-2">
          {pending ? <Spinner className="size-4" label="Updating results" /> : null}
          <div className="inline-flex rounded-lg border p-0.5" role="group" aria-label="View">
            {(
              [
                ["table", List, "Table view"],
                ["grid", LayoutGrid, "Grid view"],
              ] as const
            ).map(([view, Icon, label]) => (
              <button
                key={view}
                type="button"
                aria-pressed={params.view === view}
                aria-label={label}
                title={label}
                onClick={() => navigate({ view, page: params.page })}
                className={cn(
                  "inline-flex size-8 items-center justify-center rounded-md transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                  params.view === view
                    ? "bg-brand text-brand-foreground"
                    : "text-muted hover:bg-surface-muted",
                )}
              >
                <Icon className="size-4" aria-hidden />
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <div className="flex flex-col gap-1">
          <Label htmlFor={ids.category} className="text-xs">
            Category
          </Label>
          <Select
            id={ids.category}
            value={params.category ?? ""}
            onChange={(e) => navigate({ category: e.target.value || undefined })}
          >
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c} className="capitalize">
                {c}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={ids.status} className="text-xs">
            Status
          </Label>
          <Select
            id={ids.status}
            value={params.status ?? ""}
            onChange={(e) =>
              navigate({ status: (e.target.value || undefined) as ProductListParams["status"] })
            }
          >
            <option value="">All except archived</option>
            {PRODUCT_STATUS_FILTERS.map((s) => (
              <option key={s} value={s}>
                {PRODUCT_STATUS_FILTER_LABELS[s]}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={ids.retailer} className="text-xs">
            Retailer
          </Label>
          <Select
            id={ids.retailer}
            value={params.retailer ?? ""}
            onChange={(e) => navigate({ retailer: e.target.value || undefined })}
          >
            <option value="">All retailers</option>
            {retailerOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={ids.min} className="text-xs">
            Min price (₹)
          </Label>
          <Input
            id={ids.min}
            type="number"
            inputMode="decimal"
            min={0}
            placeholder="0"
            value={min}
            onChange={(e) => setMin(e.target.value)}
            onBlur={applyPrices}
            onKeyDown={onPriceKey}
            aria-invalid={priceInvalid || undefined}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={ids.max} className="text-xs">
            Max price (₹)
          </Label>
          <Input
            id={ids.max}
            type="number"
            inputMode="decimal"
            min={0}
            placeholder="Any"
            value={max}
            onChange={(e) => setMax(e.target.value)}
            onBlur={applyPrices}
            onKeyDown={onPriceKey}
            aria-invalid={priceInvalid || undefined}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={ids.sort} className="text-xs">
            Sort by
          </Label>
          <Select
            id={ids.sort}
            value={params.sort}
            onChange={(e) => navigate({ sort: e.target.value as ProductListParams["sort"] })}
          >
            {PRODUCT_SORTS.map((s) => (
              <option key={s} value={s}>
                {PRODUCT_SORT_LABELS[s]}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {priceInvalid ? (
        <p className="text-xs text-danger" role="alert">
          The minimum price is higher than the maximum, so nothing can match.
        </p>
      ) : null}

      {hasActiveFilters(params) ? (
        <div>
          <Button
            variant="link"
            size="sm"
            onClick={() =>
              navigate({
                q: undefined,
                category: undefined,
                status: undefined,
                retailer: undefined,
                min: undefined,
                max: undefined,
              })
            }
          >
            Clear all filters
          </Button>
        </div>
      ) : null}
    </div>
  );
}
