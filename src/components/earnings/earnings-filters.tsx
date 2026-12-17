"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { Select } from "@/components/ui/select";
import { rangeHref, type DateRange } from "@/lib/analytics/date-range";
import {
  AFFILIATE_NETWORK_LABELS,
  EARNING_STATUSES,
  EARNING_STATUS_LABELS,
} from "@/lib/constants/domain";
import { routes } from "@/lib/constants/routes";
import { earningsQuery, type EarningsParams } from "@/lib/validations/earnings";

export function EarningsFilters({ range, params }: { range: DateRange; params: EarningsParams }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const navigate = (next: Partial<EarningsParams>) =>
    startTransition(() =>
      router.replace(
        rangeHref(
          routes.admin.earnings,
          range,
          earningsQuery({ ...params, ...next, page: 1 } as EarningsParams),
        ),
        { scroll: false },
      ),
    );
  return (
    <div className="flex flex-wrap gap-2" aria-busy={pending}>
      <Select
        aria-label="Program"
        className="w-44"
        value={params.network ?? ""}
        onChange={(event) =>
          navigate({ network: (event.target.value || undefined) as EarningsParams["network"] })
        }
      >
        <option value="">All programs</option>
        {Object.entries(AFFILIATE_NETWORK_LABELS).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </Select>
      <Select
        aria-label="Status of the listed entries"
        className="w-40"
        value={params.status ?? ""}
        onChange={(event) =>
          navigate({ status: (event.target.value || undefined) as EarningsParams["status"] })
        }
      >
        <option value="">All statuses</option>
        {EARNING_STATUSES.map((value) => (
          <option key={value} value={value}>
            {EARNING_STATUS_LABELS[value]}
          </option>
        ))}
      </Select>
    </div>
  );
}
