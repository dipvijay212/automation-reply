"use client";

import { useRouter } from "next/navigation";
import { useId, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { SearchInput } from "@/components/ui/search-input";
import { Select, type SelectOption } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { NO_LINK_FILTERS, hasLinkFilters, linkListHref } from "@/lib/affiliate-links/list-params";
import {
  AFFILIATE_NETWORKS,
  AFFILIATE_NETWORK_LABELS,
  LINK_VERIFICATION_LABELS,
  PROMOTION_CHANNEL_LABELS,
  RETAILERS,
  RETAILER_LABELS,
  labelFor,
} from "@/lib/constants/domain";
import { LINK_SORT_LABELS, type LinkListParams } from "@/lib/validations/affiliate-links";
import type { ProductOption } from "@/services/affiliate-links.service";

const fromLabels = (labels: Record<string, string>): SelectOption[] =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));

/** Options for new links, plus the current value when it's an older slug. */
const withCurrent = (
  values: readonly string[],
  labels: Record<string, string>,
  current: string | undefined,
): SelectOption[] =>
  [...new Set([...values, ...(current ? [current] : [])])].map((value) => ({
    value,
    label: labelFor(labels, value),
  }));

/** Search, filters and sorting, kept in the URL and applied on the server. */
export function LinkListToolbar({
  params,
  products,
}: {
  params: LinkListParams;
  products: ProductOption[];
}) {
  const router = useRouter();
  const baseId = useId();
  const [pending, startTransition] = useTransition();

  const navigate = (overrides: Partial<LinkListParams>) =>
    startTransition(() =>
      router.replace(linkListHref(params, { page: 1, ...overrides }), { scroll: false }),
    );

  const productOptions = products.map((p) => ({
    value: p.id,
    label: `${p.name} (${p.product_code})`,
  }));
  if (params.product && !products.some((p) => p.id === params.product)) {
    productOptions.unshift({ value: params.product, label: "Selected product" });
  }

  const filters = [
    { key: "product", label: "Product", all: "All products", options: productOptions },
    {
      key: "retailer",
      label: "Retailer",
      all: "All retailers",
      options: withCurrent(RETAILERS, RETAILER_LABELS, params.retailer),
    },
    {
      key: "network",
      label: "Network",
      all: "All networks",
      options: withCurrent(AFFILIATE_NETWORKS, AFFILIATE_NETWORK_LABELS, params.network),
    },
    {
      key: "status",
      label: "Status",
      all: "Active and inactive",
      options: fromLabels({ active: "Active", inactive: "Inactive" }),
    },
    {
      key: "verification",
      label: "Verification",
      all: "Any",
      options: fromLabels(LINK_VERIFICATION_LABELS),
    },
    {
      key: "channel",
      label: "Approved channel",
      all: "Any",
      options: fromLabels(PROMOTION_CHANNEL_LABELS),
    },
  ] as const;

  return (
    <div
      className="flex flex-col gap-3 rounded-xl border bg-surface p-4 shadow-xs"
      aria-busy={pending}
    >
      <div className="flex items-center gap-3">
        <SearchInput
          label="Search affiliate links"
          placeholder="Search product, code, link or notes…"
          value={params.q ?? ""}
          onSearch={(q) => navigate({ q: q || undefined })}
          className="flex-1"
        />
        {pending ? <Spinner className="size-4" label="Updating results" /> : null}
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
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
            options={fromLabels(LINK_SORT_LABELS)}
            onChange={(e) => navigate({ sort: e.target.value as LinkListParams["sort"] })}
          />
        </div>
      </div>
      {hasLinkFilters(params) ? (
        <div>
          <Button variant="link" size="sm" onClick={() => navigate(NO_LINK_FILTERS)}>
            Clear all filters
          </Button>
        </div>
      ) : null}
    </div>
  );
}
