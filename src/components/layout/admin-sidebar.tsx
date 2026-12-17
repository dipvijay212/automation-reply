"use client";

import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { Suspense, useId } from "react";

import { Tooltip } from "@/components/ui/tooltip";
import { useLocalStorageFlag } from "@/hooks/use-local-storage-flag";
import { routes } from "@/lib/constants/routes";
import { cn } from "@/lib/utils/cn";

import { AdminNav, AdminNavFallback } from "./admin-nav";
import { Logo } from "./logo";
import { LogoutButton } from "./logout-button";

export const SIDEBAR_STORAGE_KEY = "dealkhoj:sidebar-collapsed";

/** Desktop sidebar (lg and up). Collapsed state persists in localStorage. */
export function AdminSidebar() {
  const [collapsed, setCollapsed] = useLocalStorageFlag(SIDEBAR_STORAGE_KEY, false);
  const navId = useId();
  const toggleLabel = collapsed ? "Expand sidebar" : "Collapse sidebar";
  const ToggleIcon = collapsed ? PanelLeftOpen : PanelLeftClose;

  return (
    <aside
      aria-label="Sidebar"
      className={cn(
        "sticky top-0 hidden h-dvh shrink-0 flex-col border-r bg-surface transition-[width] duration-200 ease-out lg:flex",
        collapsed ? "w-(--sidebar-width-collapsed)" : "w-(--sidebar-width)",
      )}
    >
      <div
        className={cn(
          "flex h-16 shrink-0 items-center border-b",
          collapsed ? "justify-center px-2" : "justify-between px-4",
        )}
      >
        <Logo href={routes.admin.dashboard} showWordmark={!collapsed} />
        {collapsed ? null : (
          <Tooltip content={toggleLabel} side="bottom">
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              aria-label={toggleLabel}
              aria-expanded
              aria-controls={navId}
              className="flex size-8 cursor-pointer items-center justify-center rounded-lg text-muted hover:bg-surface-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <ToggleIcon className="size-4" aria-hidden />
            </button>
          </Tooltip>
        )}
      </div>

      <div id={navId} className="flex-1 overflow-x-hidden overflow-y-auto p-3">
        <Suspense fallback={<AdminNavFallback collapsed={collapsed} />}>
          <AdminNav collapsed={collapsed} />
        </Suspense>
      </div>

      <div className="flex shrink-0 flex-col gap-0.5 border-t p-3">
        {collapsed ? (
          <Tooltip content={toggleLabel} side="right" className="w-full">
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              aria-label={toggleLabel}
              aria-expanded={false}
              aria-controls={navId}
              className="flex h-10 w-full cursor-pointer items-center justify-center rounded-lg text-muted hover:bg-surface-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <ToggleIcon className="size-[18px]" aria-hidden />
            </button>
          </Tooltip>
        ) : null}
        <LogoutButton collapsed={collapsed} />
      </div>
    </aside>
  );
}
