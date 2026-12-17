"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition, type FormEvent, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import {
  DATE_RANGES,
  DATE_RANGE_LABELS,
  MAX_RANGE_DAYS,
  rangeHref,
  type DateRange,
} from "@/lib/analytics/date-range";
import { cn } from "@/lib/utils/cn";
import { formatDate } from "@/lib/utils/format";

/** Noon UTC is the same calendar day in India. */
const showDate = (date: string) => formatDate(`${date}T12:00:00Z`);

/**
 * One row above everything it filters. The current numbers stay visible while
 * the next ones load.
 */
export function DateRangeFilter({
  path,
  range,
  today,
  query,
  children,
}: {
  path: string;
  range: DateRange;
  /** Today in India, YYYY-MM-DD. */
  today: string;
  /** Other filters to keep. Page numbers belong to one period: leave them out. */
  query?: Record<string, string | undefined>;
  /** More filters for the same row. */
  children?: ReactNode;
}) {
  const id = useId();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [custom, setCustom] = useState(range.range === "custom");
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);

  const navigate = (next: DateRange) =>
    startTransition(() => router.replace(rangeHref(path, next, query), { scroll: false }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (from && to) navigate({ range: "custom", from, to });
  };

  return (
    <div
      className="flex flex-col gap-3 rounded-xl border bg-surface p-4 shadow-xs"
      aria-busy={pending}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div role="group" aria-label="Period" className="flex flex-wrap gap-1.5">
          {DATE_RANGES.map((name) => {
            const selected = name === "custom" ? custom : !custom && range.range === name;
            return (
              <button
                key={name}
                type="button"
                aria-pressed={selected}
                aria-expanded={name === "custom" ? custom : undefined}
                onClick={() => {
                  setCustom(name === "custom");
                  if (name !== "custom") navigate({ ...range, range: name });
                }}
                className={cn(
                  "min-h-9 cursor-pointer rounded-lg border px-3 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                  selected
                    ? "border-brand bg-brand-soft text-brand"
                    : "text-muted hover:bg-surface-muted hover:text-foreground",
                )}
              >
                {DATE_RANGE_LABELS[name]}
              </button>
            );
          })}
        </div>
        {children}
        {pending ? <Spinner className="size-4" label="Updating numbers" /> : null}
      </div>
      {custom ? (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3 border-t pt-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-from`}>From</Label>
            <Input
              id={`${id}-from`}
              type="date"
              required
              max={today}
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-to`}>To</Label>
            <Input
              id={`${id}-to`}
              type="date"
              required
              min={from || undefined}
              max={today}
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          </div>
          <Button type="submit" variant="secondary" loading={pending}>
            Show
          </Button>
          <p className="text-xs text-muted">At most {MAX_RANGE_DAYS} days.</p>
        </form>
      ) : null}
      <p className="text-xs text-muted">
        {range.from === range.to
          ? showDate(range.from)
          : `${showDate(range.from)} to ${showDate(range.to)}`}
        , India time
      </p>
    </div>
  );
}
