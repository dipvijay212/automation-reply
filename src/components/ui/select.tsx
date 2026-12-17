import { ChevronDown } from "lucide-react";
import { type ComponentProps } from "react";

import { cn } from "@/lib/utils/cn";

import { fieldBaseClass } from "./input";

export type SelectOption = { value: string; label: string; disabled?: boolean };

/**
 * Native select (best keyboard, screen-reader and mobile support).
 * Pass `options`, or `<option>` children for full control.
 */
export function Select({
  className,
  options,
  placeholder,
  children,
  ...props
}: ComponentProps<"select"> & { options?: SelectOption[]; placeholder?: string }) {
  return (
    <div className="relative">
      <select
        className={cn(fieldBaseClass, "h-10 cursor-pointer appearance-none pr-9", className)}
        {...props}
      >
        {placeholder ? (
          <option value="" disabled>
            {placeholder}
          </option>
        ) : null}
        {options?.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
        {children}
      </select>
      <ChevronDown
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted"
        aria-hidden
      />
    </div>
  );
}
