import { CheckCircle2, CircleAlert, XCircle } from "lucide-react";

import { Badge, type BadgeTone } from "@/components/ui/badge";
import type { HealthCheck, HealthState } from "@/types/domain";

const stateMeta: Record<
  HealthState,
  { tone: BadgeTone; label: string; icon: typeof CheckCircle2 }
> = {
  ok: { tone: "success", label: "OK", icon: CheckCircle2 },
  warning: { tone: "warning", label: "Check", icon: CircleAlert },
  error: { tone: "danger", label: "Problem", icon: XCircle },
};

export function HealthStatusList({ checks }: { checks: HealthCheck[] }) {
  return (
    <ul className="divide-y">
      {checks.map((check) => {
        const meta = stateMeta[check.state];
        const Icon = meta.icon;
        return (
          <li key={check.id} className="flex items-start justify-between gap-3 py-3">
            <div className="flex min-w-0 items-start gap-3">
              <Icon
                className={
                  check.state === "ok"
                    ? "mt-0.5 size-4 shrink-0 text-success"
                    : check.state === "warning"
                      ? "mt-0.5 size-4 shrink-0 text-warning"
                      : "mt-0.5 size-4 shrink-0 text-danger"
                }
                aria-hidden
              />
              <div className="min-w-0">
                <p className="text-sm font-medium">{check.label}</p>
                <p className="text-xs break-words text-muted">{check.detail}</p>
              </div>
            </div>
            <Badge tone={meta.tone}>{meta.label}</Badge>
          </li>
        );
      })}
    </ul>
  );
}
