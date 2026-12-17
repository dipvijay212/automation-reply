"use client";

import { useRouter } from "next/navigation";
import { useId, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { SearchInput } from "@/components/ui/search-input";
import { Select, type SelectOption } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { NO_MEDIA_FILTERS, hasMediaFilters, mediaListHref } from "@/lib/instagram/media";
import {
  MEDIA_AUTOMATION_LABELS,
  MEDIA_AVAILABILITY_LABELS,
  MEDIA_KIND_LABELS,
  MEDIA_SORT_LABELS,
  NO_PRODUCT,
  type MediaListParams,
} from "@/lib/validations/instagram-media";
import type { ProductOption } from "@/services/affiliate-links.service";

const fromLabels = (labels: Record<string, string>): SelectOption[] =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));

/** Search, filters and sorting, kept in the URL and applied on the server. */
export function MediaListToolbar({
  params,
  products,
}: {
  params: MediaListParams;
  products: ProductOption[];
}) {
  const router = useRouter();
  const baseId = useId();
  const [pending, startTransition] = useTransition();
  const navigate = (overrides: Partial<MediaListParams>) =>
    startTransition(() =>
      router.replace(mediaListHref(params, { page: 1, ...overrides }), { scroll: false }),
    );

  const productOptions = [
    { value: NO_PRODUCT, label: "Without a product" },
    ...products.map((p) => ({ value: p.id, label: `${p.name} (${p.product_code})` })),
  ];
  if (params.product && !productOptions.some((o) => o.value === params.product)) {
    productOptions.push({ value: params.product, label: "Selected product" });
  }

  const filters = [
    { key: "type", label: "Type", all: "All types", options: fromLabels(MEDIA_KIND_LABELS) },
    { key: "product", label: "Product", all: "All products", options: productOptions },
    {
      key: "automation",
      label: "Automation",
      all: "Any",
      options: fromLabels(MEDIA_AUTOMATION_LABELS),
    },
    {
      key: "availability",
      label: "Availability",
      all: "Any",
      options: fromLabels(MEDIA_AVAILABILITY_LABELS),
    },
  ] as const;

  return (
    <div
      className="flex flex-col gap-3 rounded-xl border bg-surface p-4 shadow-xs"
      aria-busy={pending}
    >
      <div className="flex items-center gap-3">
        <SearchInput
          label="Search posts"
          placeholder="Search caption, link or product…"
          value={params.q ?? ""}
          onSearch={(q) => navigate({ q: q || undefined })}
          className="flex-1"
        />
        {pending ? <Spinner className="size-4" label="Updating results" /> : null}
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {filters.map(({ key, label, all, options }) => (
          <div key={key} className="flex min-w-0 flex-col gap-1">
            <Label htmlFor={`${baseId}-${key}`} className="text-xs">
              {label}
            </Label>
            <Select
              id={`${baseId}-${key}`}
              value={params[key] ?? ""}
              onChange={(e) => navigate({ [key]: e.target.value || undefined })}
            >
              <option value="">{all}</option>
              {options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </div>
        ))}
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor={`${baseId}-sort`} className="text-xs">
            Sort by
          </Label>
          <Select
            id={`${baseId}-sort`}
            value={params.sort}
            options={fromLabels(MEDIA_SORT_LABELS)}
            onChange={(e) => navigate({ sort: e.target.value as MediaListParams["sort"] })}
          />
        </div>
      </div>
      {hasMediaFilters(params) ? (
        <div>
          <Button variant="link" size="sm" onClick={() => navigate(NO_MEDIA_FILTERS)}>
            Clear all filters
          </Button>
        </div>
      ) : null}
    </div>
  );
}
