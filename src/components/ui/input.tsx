import { type ComponentProps } from "react";

import { cn } from "@/lib/utils/cn";

export const fieldBaseClass = cn(
  "w-full rounded-lg border border-border-strong bg-surface px-3 text-sm text-foreground shadow-xs placeholder:text-muted",
  "transition-colors focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/20 focus-visible:outline-none",
  "disabled:cursor-not-allowed disabled:bg-surface-muted disabled:opacity-60",
  "aria-invalid:border-danger aria-invalid:focus-visible:ring-danger/20",
);

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(fieldBaseClass, "h-10", className)} {...props} />;
}
