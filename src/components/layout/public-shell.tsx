import { type ReactNode } from "react";

import { cn } from "@/lib/utils/cn";

import { PublicFooter } from "./public-footer";
import { PublicHeader } from "./public-header";

/** Header, centred content column and footer shared by all public pages. */
export function PublicShell({
  width = "narrow",
  children,
}: {
  /** `wide` for product grids; legal pages read better in a narrow column. */
  width?: "narrow" | "wide";
  children: ReactNode;
}) {
  const column = cn("mx-auto w-full px-4", width === "wide" ? "max-w-5xl" : "max-w-2xl");
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main-content"
        className="sr-only z-50 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-brand-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>
      <PublicHeader className={column} />
      <main
        id="main-content"
        tabIndex={-1}
        className={cn(column, "flex flex-1 flex-col outline-none")}
      >
        {children}
      </main>
      <PublicFooter className={column} />
    </div>
  );
}
