"use client";

import { Camera } from "lucide-react";
import Link from "next/link";

import { Tooltip } from "@/components/ui/tooltip";
import { routes } from "@/lib/constants/routes";
import { CONNECTION_STATES, type InstagramConnectionState } from "@/lib/instagram/connection-state";
import { cn } from "@/lib/utils/cn";

const TONES = {
  neutral: { dot: "bg-slate-400", pill: "border-border-strong bg-surface text-muted" },
  success: { dot: "bg-success", pill: "border-success/30 bg-success-soft text-success" },
  warning: { dot: "bg-warning", pill: "border-warning/30 bg-warning-soft text-warning" },
  danger: { dot: "bg-danger", pill: "border-danger/30 bg-danger-soft text-danger" },
} as const;

const UNKNOWN = {
  label: "Unknown",
  tone: "danger",
  hint: "Instagram status could not be determined. Check System Health.",
} as const;

/** Header pill showing the Instagram connection state. */
export function InstagramStatusIndicator({
  state,
}: {
  state: InstagramConnectionState | "unknown";
}) {
  const meta = state === "unknown" ? UNKNOWN : CONNECTION_STATES[state];
  const tone = TONES[meta.tone];
  return (
    <Tooltip content={meta.hint} side="bottom">
      <Link
        href={routes.admin.instagram}
        aria-label={`Instagram: ${meta.label}. Open Instagram settings`}
        className={cn(
          "inline-flex h-9 items-center gap-2 rounded-full border px-2.5 text-xs font-medium transition-colors hover:brightness-95",
          "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          tone.pill,
        )}
      >
        <span className="relative">
          <Camera className="size-4" aria-hidden />
          <span
            aria-hidden
            className={cn(
              "absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-surface",
              tone.dot,
            )}
          />
        </span>
        <span className="hidden md:inline">Instagram · {meta.label}</span>
      </Link>
    </Tooltip>
  );
}
