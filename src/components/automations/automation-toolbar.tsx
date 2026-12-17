"use client";

import { X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { automationListHref } from "@/lib/automations/form-state";
import {
  AUTOMATION_STATUS_LABELS,
  type AutomationListParams,
  type AutomationStatus,
} from "@/lib/validations/automations";

export function AutomationToolbar({
  params,
  reelName,
}: {
  params: AutomationListParams;
  /** Set when the list is limited to one post. */
  reelName: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const navigate = (overrides: Partial<AutomationListParams>) =>
    startTransition(() =>
      router.replace(automationListHref(params, { page: 1, ...overrides }), { scroll: false }),
    );
  return (
    <div
      className="flex flex-col gap-3 rounded-xl border bg-surface p-4 shadow-xs sm:flex-row sm:items-center"
      aria-busy={pending}
    >
      <SearchInput
        label="Search automations"
        placeholder="Search by name…"
        value={params.q ?? ""}
        onSearch={(q) => navigate({ q: q || undefined })}
        className="flex-1"
      />
      <Select
        aria-label="Status"
        className="sm:w-48"
        value={params.status ?? ""}
        onChange={(e) =>
          navigate({ status: (e.target.value || undefined) as AutomationStatus | undefined })
        }
      >
        <option value="">Active and paused</option>
        {Object.entries(AUTOMATION_STATUS_LABELS).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </Select>
      {reelName ? (
        <Button variant="secondary" size="sm" onClick={() => navigate({ reel: undefined })}>
          <span className="max-w-48 truncate">{reelName}</span>
          <X className="size-4" aria-hidden />
          <span className="sr-only">Show all posts</span>
        </Button>
      ) : null}
      {pending ? <Spinner className="size-4" label="Updating results" /> : null}
    </div>
  );
}
