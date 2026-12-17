"use client";

import { Loader2, LogOut } from "lucide-react";
import { useFormStatus } from "react-dom";

import { Tooltip } from "@/components/ui/tooltip";
import { signOut } from "@/lib/auth/actions";
import { cn } from "@/lib/utils/cn";

import { navItemClass } from "./admin-nav";

function SubmitButton({ collapsed }: { collapsed: boolean }) {
  const { pending } = useFormStatus();
  const Icon = pending ? Loader2 : LogOut;

  return (
    <Tooltip content="Logout" side="right" disabled={!collapsed} className="w-full">
      <button
        type="submit"
        disabled={pending}
        aria-label={collapsed ? "Logout" : undefined}
        className={cn(
          navItemClass(false, collapsed),
          "w-full cursor-pointer hover:bg-danger-soft hover:text-danger",
        )}
      >
        <Icon className={cn("size-[18px] shrink-0", pending && "animate-spin")} aria-hidden />
        {collapsed ? null : <span>{pending ? "Logging out…" : "Logout"}</span>}
      </button>
    </Tooltip>
  );
}

export function LogoutButton({ collapsed = false }: { collapsed?: boolean }) {
  return (
    <form action={signOut}>
      <SubmitButton collapsed={collapsed} />
    </form>
  );
}
