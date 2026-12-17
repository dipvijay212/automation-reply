"use client";

import { useId } from "react";

import { cn } from "@/lib/utils/cn";

export type SwitchProps = {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  /** Visible label. Omit only if you pass `aria-label`. */
  label?: string;
  description?: string;
  "aria-label"?: string;
  disabled?: boolean;
  /** Include the value in native form submissions as "on" / "off". */
  name?: string;
  size?: "sm" | "md";
  className?: string;
};

/** Accessible on/off toggle (`role="switch"`). Space and Enter toggle it. */
export function Switch({
  checked,
  onCheckedChange,
  label,
  description,
  "aria-label": ariaLabel,
  disabled = false,
  name,
  size = "md",
  className,
}: SwitchProps) {
  const controlId = useId();
  const descriptionId = useId();

  const control = (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      id={controlId}
      aria-label={label ? undefined : ariaLabel}
      aria-describedby={description ? descriptionId : undefined}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        "relative inline-flex shrink-0 cursor-pointer items-center rounded-full transition-colors",
        "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none",
        "disabled:cursor-not-allowed disabled:opacity-50",
        size === "sm" ? "h-5 w-9" : "h-6 w-11",
        checked ? "bg-brand" : "bg-border-strong",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "inline-block rounded-full bg-white shadow-sm transition-transform",
          size === "sm" ? "size-4" : "size-5",
          checked
            ? size === "sm"
              ? "translate-x-[18px]"
              : "translate-x-[22px]"
            : "translate-x-0.5",
        )}
      />
      {name ? <input type="hidden" name={name} value={checked ? "on" : "off"} /> : null}
    </button>
  );

  if (!label) return <span className={className}>{control}</span>;

  return (
    <div className={cn("flex items-start justify-between gap-4", className)}>
      <div className="space-y-0.5">
        <label htmlFor={controlId} className="cursor-pointer text-sm font-medium">
          {label}
        </label>
        {description ? (
          <p id={descriptionId} className="text-xs text-muted">
            {description}
          </p>
        ) : null}
      </div>
      {control}
    </div>
  );
}
