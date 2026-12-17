import { type ReactNode } from "react";

/** Prose wrapper for legal and policy pages. */
export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <article className="flex flex-col gap-4 py-8 text-sm leading-6 [&_h2]:mt-4 [&_h2]:text-base [&_h2]:font-semibold [&_p]:text-muted [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:text-muted">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {children}
    </article>
  );
}
