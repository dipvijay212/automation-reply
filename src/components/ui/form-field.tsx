import { type ReactNode } from "react";

import { cn } from "@/lib/utils/cn";

import { Label } from "./label";

/**
 * Label + control + hint/error wrapper. Pass the control's `id` as `htmlFor`
 * and set `aria-invalid` / `aria-describedby` on the control using
 * `fieldMessageId(htmlFor)`.
 */
export function FormField({
  label,
  htmlFor,
  error,
  hint,
  required,
  className,
  children,
}: {
  label: string;
  htmlFor: string;
  error?: string;
  hint?: string;
  required?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const messageId = fieldMessageId(htmlFor);
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <Label htmlFor={htmlFor}>
        {label}
        {required ? <span className="text-danger"> *</span> : null}
      </Label>
      {children}
      {error ? (
        <p id={messageId} role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={messageId} className="text-xs text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function fieldMessageId(id: string) {
  return `${id}-message`;
}
