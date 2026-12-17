"use client";

import { Bell, BellOff } from "lucide-react";

import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Popover } from "@/components/ui/popover";

/**
 * Notification area. No notification source exists yet, so it always shows
 * the empty state (no fake alerts). Later phases will feed it failed
 * automations, expiring tokens and webhook errors.
 */
export function NotificationsMenu() {
  return (
    <Popover
      title="Notifications"
      triggerLabel="Notifications"
      triggerClassName={buttonVariants({ variant: "ghost", size: "icon" })}
      trigger={<Bell className="size-5 text-slate-600" aria-hidden />}
    >
      <div className="flex items-center justify-between border-b px-4 py-3">
        <h2 className="text-sm font-semibold">Notifications</h2>
      </div>
      <EmptyState
        compact
        icon={BellOff}
        title="No notifications"
        description="Alerts about failed automations, expiring Instagram tokens and webhook errors will appear here."
      />
    </Popover>
  );
}
