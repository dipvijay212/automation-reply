"use client";

import { usePathname } from "next/navigation";

import { Breadcrumbs, type BreadcrumbItem } from "@/components/ui/breadcrumbs";
import { Skeleton } from "@/components/ui/skeleton";
import { findNavMatch } from "@/lib/constants/navigation";
import { routes } from "@/lib/constants/routes";

/** Current page title with its breadcrumb trail, derived from the sidebar config. */
export function HeaderTitle() {
  const pathname = usePathname();
  const match = findNavMatch(pathname);
  const title = match?.item.title ?? "Admin";

  const crumbs: BreadcrumbItem[] = [{ label: "Admin", href: routes.admin.dashboard }];
  if (match?.sectionTitle && match.sectionTitle !== match.item.title) {
    crumbs.push({ label: match.sectionTitle });
  }
  crumbs.push({ label: title });

  return (
    <div className="flex min-w-0 flex-col justify-center">
      <Breadcrumbs items={crumbs} className="hidden sm:block" />
      <p className="truncate text-base font-semibold sm:text-lg">{title}</p>
    </div>
  );
}

export function HeaderTitleFallback() {
  return (
    <div className="flex flex-col gap-1.5" aria-hidden>
      <Skeleton className="hidden h-3 w-32 sm:block" />
      <Skeleton className="h-5 w-28" />
    </div>
  );
}
