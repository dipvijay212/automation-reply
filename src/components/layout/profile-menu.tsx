"use client";

import { Activity, ChevronDown, LogOut, Settings } from "lucide-react";

import { DropdownMenu, MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/dropdown-menu";
import { signOut } from "@/lib/auth/actions";
import { routes } from "@/lib/constants/routes";

function initials(email: string) {
  return email.slice(0, 2).toUpperCase();
}

export function ProfileMenu({ email }: { email: string }) {
  return (
    <DropdownMenu
      triggerLabel="Account menu"
      triggerClassName="gap-2 rounded-full p-0.5 pr-1.5 hover:bg-surface-muted"
      trigger={
        <>
          <span className="flex size-8 items-center justify-center rounded-full bg-brand text-xs font-semibold text-brand-foreground">
            {initials(email)}
          </span>
          <ChevronDown className="hidden size-4 text-muted sm:block" aria-hidden />
        </>
      }
    >
      <MenuLabel className="pb-2">
        <span className="block text-[11px] tracking-wide uppercase">Signed in as</span>
        <span className="block truncate text-sm font-medium text-foreground">{email}</span>
        <span className="block">Administrator</span>
      </MenuLabel>
      <MenuSeparator />
      <MenuItem
        href={routes.admin.settings}
        icon={<Settings className="size-4 text-muted" aria-hidden />}
      >
        Settings
      </MenuItem>
      <MenuItem
        href={routes.admin.systemHealth}
        icon={<Activity className="size-4 text-muted" aria-hidden />}
      >
        System Health
      </MenuItem>
      <MenuSeparator />
      <form action={signOut} role="none">
        <MenuItem type="submit" tone="danger" icon={<LogOut className="size-4" aria-hidden />}>
          Logout
        </MenuItem>
      </form>
    </DropdownMenu>
  );
}
