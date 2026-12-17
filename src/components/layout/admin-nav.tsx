"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { Tooltip } from "@/components/ui/tooltip";
import { adminNavigation, isNavItemActive } from "@/lib/constants/navigation";
import { cn } from "@/lib/utils/cn";

export function navItemClass(active: boolean, collapsed: boolean) {
  return cn(
    "group relative flex h-10 items-center gap-3 rounded-lg text-sm font-medium transition-colors",
    "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
    collapsed ? "justify-center px-0" : "px-3",
    active
      ? "bg-brand-soft text-brand"
      : "text-slate-600 hover:bg-surface-muted hover:text-foreground",
  );
}

/**
 * Sidebar links. Reads the pathname, so render it inside `<Suspense>`.
 * In collapsed mode labels become tooltips and accessible names.
 */
export function AdminNav({
  collapsed = false,
  onNavigate,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();

  return (
    <nav aria-label="Admin" className="flex flex-col gap-5">
      {adminNavigation.map((section, index) => (
        <div key={section.title ?? `section-${index}`} className="flex flex-col gap-0.5">
          {section.title ? (
            collapsed ? (
              <div className="mx-3 mb-1 h-px bg-border" role="presentation" />
            ) : (
              <p className="px-3 pb-1 text-[11px] font-semibold tracking-wider text-muted uppercase">
                {section.title}
              </p>
            )
          ) : null}
          <ul className="flex flex-col gap-0.5">
            {section.items.map((item) => {
              const active = isNavItemActive(pathname, item.href);
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <Tooltip
                    content={item.title}
                    side="right"
                    disabled={!collapsed}
                    className="w-full"
                  >
                    <Link
                      href={item.href}
                      onNavigate={onNavigate}
                      aria-current={active ? "page" : undefined}
                      aria-label={collapsed ? item.title : undefined}
                      className={cn(navItemClass(active, collapsed), "w-full")}
                    >
                      {active ? (
                        <span
                          aria-hidden
                          className="absolute top-2 bottom-2 left-0 w-0.5 rounded-full bg-brand"
                        />
                      ) : null}
                      <Icon
                        className={cn(
                          "size-[18px] shrink-0",
                          active ? "text-brand" : "text-slate-500 group-hover:text-foreground",
                        )}
                        aria-hidden
                      />
                      {collapsed ? null : <span className="truncate">{item.title}</span>}
                    </Link>
                  </Tooltip>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function AdminNavFallback({ collapsed = false }: { collapsed?: boolean }) {
  return (
    <div className="flex flex-col gap-2" aria-hidden>
      {Array.from({ length: 10 }, (_, i) => (
        <div
          key={i}
          className={cn(
            "h-10 animate-pulse rounded-lg bg-surface-muted",
            collapsed && "mx-auto w-10",
          )}
        />
      ))}
    </div>
  );
}
