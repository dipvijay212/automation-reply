"use client";

import { X } from "lucide-react";
import { useId, type ReactNode } from "react";

import { useNativeDialog } from "@/hooks/use-native-dialog";
import { cn } from "@/lib/utils/cn";

import { Button } from "./button";

/** Side panel built on the native `<dialog>` element (used for mobile navigation). */
export function Drawer({
  open,
  onClose,
  title,
  side = "left",
  header,
  children,
  className,
}: {
  open: boolean;
  onClose: () => void;
  /** Accessible name; visually hidden when `header` is provided. */
  title: string;
  side?: "left" | "right";
  header?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const dialogProps = useNativeDialog(open, onClose);
  const titleId = useId();

  return (
    <dialog
      {...dialogProps}
      aria-labelledby={titleId}
      className={cn(
        "m-0 h-dvh max-h-none w-80 max-w-[85vw] bg-surface p-0 text-foreground shadow-xl backdrop:bg-slate-950/50",
        side === "left" ? "mr-auto" : "ml-auto",
        className,
      )}
    >
      <div className="flex h-full flex-col">
        <div className="flex h-16 items-center justify-between gap-2 border-b px-4">
          {header ? (
            <>
              <h2 id={titleId} className="sr-only">
                {title}
              </h2>
              {header}
            </>
          ) : (
            <h2 id={titleId} className="text-base font-semibold">
              {title}
            </h2>
          )}
          <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={onClose}>
            <X className="size-4" aria-hidden />
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto p-3">{children}</div>
      </div>
    </dialog>
  );
}
