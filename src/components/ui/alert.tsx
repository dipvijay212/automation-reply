import { AlertTriangle, CheckCircle2, Info, XCircle, type LucideIcon } from "lucide-react";
import { type ReactNode } from "react";

import { cn } from "@/lib/utils/cn";

const tones: Record<
  "info" | "success" | "warning" | "danger",
  { icon: LucideIcon; className: string }
> = {
  info: { icon: Info, className: "border-info/20 bg-info-soft text-info" },
  success: { icon: CheckCircle2, className: "border-success/20 bg-success-soft text-success" },
  warning: { icon: AlertTriangle, className: "border-warning/25 bg-warning-soft text-warning" },
  danger: { icon: XCircle, className: "border-danger/20 bg-danger-soft text-danger" },
};

export type AlertTone = keyof typeof tones;

/**
 * Inline message banner. `danger`/`warning` use role="alert" (announced
 * immediately); others use role="status".
 */
export function Alert({
  tone = "info",
  title,
  children,
  className,
}: {
  tone?: AlertTone;
  title?: string;
  children?: ReactNode;
  className?: string;
}) {
  const { icon: Icon, className: toneClass } = tones[tone];
  return (
    <div
      role={tone === "danger" || tone === "warning" ? "alert" : "status"}
      className={cn("flex gap-3 rounded-lg border px-3.5 py-3 text-sm", toneClass, className)}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="space-y-0.5">
        {title ? <p className="font-medium">{title}</p> : null}
        {children ? <div className="text-foreground/80">{children}</div> : null}
      </div>
    </div>
  );
}
