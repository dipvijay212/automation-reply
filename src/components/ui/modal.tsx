"use client";

import { X } from "lucide-react";
import { useId, type ReactNode } from "react";

import { useNativeDialog } from "@/hooks/use-native-dialog";
import { cn } from "@/lib/utils/cn";

import { Button } from "./button";

const sizes = {
  sm: "sm:max-w-sm",
  md: "sm:max-w-lg",
  lg: "sm:max-w-2xl",
} as const;

export type ModalProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  /** Action buttons, rendered right-aligned (stacked on mobile). */
  footer?: ReactNode;
  size?: keyof typeof sizes;
  /** Hide the X button (e.g. while a request is running). */
  hideCloseButton?: boolean;
  /** Role override; `alertdialog` for confirmations. */
  role?: "dialog" | "alertdialog";
  className?: string;
};

/**
 * Accessible modal built on the native `<dialog>` element.
 * On phones it docks to the bottom of the screen; on larger screens it centres.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
  hideCloseButton = false,
  role = "dialog",
  className,
}: ModalProps) {
  const dialogProps = useNativeDialog(open, onClose);
  const titleId = useId();
  const descriptionId = useId();

  return (
    <dialog
      {...dialogProps}
      role={role}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      className={cn(
        "m-0 mt-auto w-full max-w-none bg-transparent p-0 text-foreground backdrop:bg-slate-950/50 backdrop:backdrop-blur-[2px]",
        "sm:m-auto sm:px-4",
        sizes[size],
        "sm:w-full",
        className,
      )}
    >
      {open ? (
        <div className="flex max-h-[90dvh] flex-col rounded-t-2xl border bg-surface shadow-xl sm:rounded-2xl">
          <div className="flex items-start justify-between gap-4 p-5 pb-3">
            <div className="space-y-1">
              <h2 id={titleId} className="text-lg font-semibold">
                {title}
              </h2>
              {description ? (
                <div id={descriptionId} className="text-sm text-muted">
                  {description}
                </div>
              ) : null}
            </div>
            {hideCloseButton ? null : (
              <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={onClose}>
                <X className="size-4" aria-hidden />
              </Button>
            )}
          </div>
          {children ? <div className="overflow-y-auto px-5 pb-5">{children}</div> : null}
          {footer ? (
            <div className="flex flex-col-reverse gap-2 border-t bg-surface-muted/50 px-5 py-4 sm:flex-row sm:justify-end sm:rounded-b-2xl">
              {footer}
            </div>
          ) : null}
        </div>
      ) : null}
    </dialog>
  );
}
