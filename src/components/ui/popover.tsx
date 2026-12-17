"use client";

import { useId, type ReactNode } from "react";

import { usePopover } from "@/hooks/use-popover";
import { cn } from "@/lib/utils/cn";

/**
 * Non-modal floating panel for rich content (e.g. notifications).
 * Use `DropdownMenu` instead when the content is a list of actions.
 */
export function Popover({
  trigger,
  triggerLabel,
  triggerClassName,
  title,
  align = "end",
  className,
  children,
}: {
  trigger: ReactNode;
  triggerLabel: string;
  triggerClassName?: string;
  /** Accessible name of the panel. */
  title: string;
  align?: "start" | "end";
  className?: string;
  children: ReactNode;
}) {
  const { open, setOpen, triggerRef, contentRef } = usePopover();
  const panelId = useId();

  return (
    <div className="relative inline-flex">
      <button
        ref={triggerRef}
        type="button"
        aria-label={triggerLabel}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "inline-flex items-center rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          triggerClassName,
        )}
      >
        {trigger}
      </button>
      {open ? (
        <div
          ref={contentRef}
          id={panelId}
          role="dialog"
          aria-label={title}
          className={cn(
            "absolute top-full z-50 mt-2 w-[min(22rem,calc(100vw-2rem))] rounded-xl border bg-surface shadow-lg ring-1 ring-black/5",
            align === "end" ? "right-0" : "left-0",
            className,
          )}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}
