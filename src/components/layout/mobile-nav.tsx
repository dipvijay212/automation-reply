"use client";

import { Menu } from "lucide-react";
import { Suspense, useState } from "react";

import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { routes } from "@/lib/constants/routes";

import { AdminNav, AdminNavFallback } from "./admin-nav";
import { Logo } from "./logo";
import { LogoutButton } from "./logout-button";

/** Navigation drawer for screens below `lg`. */
export function MobileNav() {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);

  return (
    <div className="lg:hidden">
      <Button
        variant="ghost"
        size="icon"
        aria-label="Open navigation"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <Menu className="size-5" aria-hidden />
      </Button>

      <Drawer
        open={open}
        onClose={close}
        title="Navigation"
        header={<Logo href={routes.admin.dashboard} />}
      >
        <div className="flex min-h-full flex-col justify-between gap-6">
          <Suspense fallback={<AdminNavFallback />}>
            <AdminNav onNavigate={close} />
          </Suspense>
          <div className="border-t pt-3">
            <LogoutButton />
          </div>
        </div>
      </Drawer>
    </div>
  );
}
