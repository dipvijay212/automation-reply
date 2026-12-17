import { Search } from "lucide-react";
import Form from "next/form";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RETAILER_LABELS, labelFor } from "@/lib/constants/domain";
import { routes } from "@/lib/constants/routes";
import { cn } from "@/lib/utils/cn";
import { shopHref, type ShopParams } from "@/lib/validations/shop";

/** A GET form and plain links: works before (and without) JavaScript. */
export function ShopFilters({
  params,
  categories,
  retailers,
}: {
  params: ShopParams;
  categories: string[];
  retailers: string[];
}) {
  return (
    <div className="flex flex-col gap-3">
      <Form action={routes.shop} role="search" className="flex gap-2" scroll={false}>
        <Input
          // Remounted when the search changes through a link, e.g. "Clear".
          key={params.q ?? ""}
          type="search"
          name="q"
          defaultValue={params.q}
          maxLength={100}
          aria-label="Search by product name or code"
          placeholder="Product name or code"
          className="h-11 text-base sm:text-sm"
        />
        {params.category ? <input type="hidden" name="category" value={params.category} /> : null}
        {params.retailer ? <input type="hidden" name="retailer" value={params.retailer} /> : null}
        <Button type="submit" size="lg" aria-label="Search" className="px-4">
          <Search className="size-5" aria-hidden />
        </Button>
      </Form>
      <FilterRow
        label="Category"
        all="All categories"
        options={categories.map((value) => ({ value, label: value }))}
        selected={params.category}
        href={(category) => shopHref({ ...params, category, page: 1 })}
      />
      <FilterRow
        label="Retailer"
        all="All retailers"
        options={retailers.map((value) => ({ value, label: labelFor(RETAILER_LABELS, value) }))}
        selected={params.retailer}
        href={(retailer) => shopHref({ ...params, retailer, page: 1 })}
      />
    </div>
  );
}

function FilterRow({
  label,
  all,
  options,
  selected,
  href,
}: {
  label: string;
  all: string;
  options: { value: string; label: string }[];
  selected?: string;
  href: (value?: string) => string;
}) {
  if (options.length === 0) return null;
  return (
    <nav aria-label={`Filter by ${label.toLowerCase()}`}>
      {/* Scrolls sideways on phones; -m/p keep focus rings from being cut off. */}
      <ul className="-m-1 flex [scrollbar-width:none] gap-2 overflow-x-auto p-1 sm:flex-wrap">
        {[{ value: undefined, label: all }, ...options].map((option) => {
          const current = option.value === selected;
          return (
            <li key={option.value ?? ""}>
              <Link
                href={href(option.value)}
                scroll={false}
                aria-current={current ? "true" : undefined}
                className={cn(
                  "inline-flex h-10 items-center rounded-full border px-4 text-sm font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                  current
                    ? "border-brand bg-brand text-brand-foreground"
                    : "bg-surface hover:bg-surface-muted",
                )}
              >
                <span className="inline-block first-letter:uppercase">{option.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
