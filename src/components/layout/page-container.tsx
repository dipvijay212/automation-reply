import { type ReactNode } from "react";

import { cn } from "@/lib/utils/cn";

import { PageHeader } from "./page-header";

const widths = {
  narrow: "max-w-3xl",
  default: "max-w-7xl",
  full: "max-w-none",
} as const;

/**
 * Standard admin page wrapper: heading, optional actions, consistent width
 * and vertical rhythm. Every admin page should render inside one.
 */
export function PageContainer({
  title,
  description,
  actions,
  width = "default",
  className,
  children,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  width?: keyof typeof widths;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("mx-auto flex w-full flex-col gap-6", widths[width], className)}>
      <PageHeader title={title} description={description} actions={actions} />
      {children}
    </div>
  );
}

/** Titled card section inside a page. */
export function PageSection({
  title,
  description,
  actions,
  className,
  contentClassName,
  children,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
  contentClassName?: string;
  children: ReactNode;
}) {
  return (
    <section className={cn("rounded-xl border bg-surface shadow-xs", className)}>
      <div className="flex flex-col gap-3 border-b px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-0.5">
          <h2 className="text-base font-semibold">{title}</h2>
          {description ? <p className="text-sm text-muted">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
      <div className={cn("p-5", contentClassName)}>{children}</div>
    </section>
  );
}
