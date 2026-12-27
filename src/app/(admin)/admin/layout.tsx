import type { Metadata } from "next";
import { Suspense } from "react";

import { AdminGate } from "@/components/layout/admin-gate";
import { AdminHeader } from "@/components/layout/admin-header";
import { AdminSidebar } from "@/components/layout/admin-sidebar";
import { AuthListener } from "@/components/layout/auth-listener";
import { PageSkeleton } from "@/components/layout/page-skeleton";
import { siteConfig } from "@/lib/constants/site";

export const metadata: Metadata = {
  title: { default: "Admin", template: `%s · ${siteConfig.name} Admin` },
  robots: { index: false, follow: false },
};
// Every /admin route is auth-gated and loads live uncached Supabase data.
export const instant = false;

export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <div className="flex min-h-dvh bg-background">
      <a
        href="#main-content"
        className="sr-only z-50 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-brand-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>
      <AuthListener />
      <AdminSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <AdminHeader />
        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 px-4 py-6 outline-none sm:px-6 lg:px-8 lg:py-8"
        >
          <Suspense fallback={<PageSkeleton />}>
            <AdminGate>{children}</AdminGate>
          </Suspense>
        </main>
      </div>
    </div>
  );
}
