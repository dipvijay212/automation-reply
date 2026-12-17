import { Suspense } from "react";

import { InstagramStatusIndicator } from "@/components/instagram/instagram-status-indicator";
import { Skeleton } from "@/components/ui/skeleton";
import { getAdminSession } from "@/lib/auth/dal";
import type { InstagramConnectionState } from "@/lib/instagram/connection-state";
import { getInstagramConnection } from "@/services/instagram.service";

import { HeaderTitle, HeaderTitleFallback } from "./header-title";
import { MobileNav } from "./mobile-nav";
import { NotificationsMenu } from "./notifications-menu";
import { ProfileMenu } from "./profile-menu";

async function InstagramStatus() {
  const session = await getAdminSession();
  if (!session) return null;

  let state: InstagramConnectionState | "unknown";
  try {
    state = (await getInstagramConnection()).state;
  } catch {
    state = "unknown";
  }
  return <InstagramStatusIndicator state={state} />;
}

async function AdminProfile() {
  const session = await getAdminSession();
  if (!session) return null;
  return <ProfileMenu email={session.email} />;
}

export function AdminHeader() {
  return (
    <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-2 border-b bg-surface/90 px-3 backdrop-blur-md sm:gap-3 sm:px-6">
      <MobileNav />
      <Suspense fallback={<HeaderTitleFallback />}>
        <HeaderTitle />
      </Suspense>
      <div className="ml-auto flex items-center gap-1 sm:gap-2">
        <Suspense fallback={<Skeleton className="h-9 w-9 rounded-full md:w-44" />}>
          <InstagramStatus />
        </Suspense>
        <NotificationsMenu />
        <Suspense fallback={<Skeleton className="size-9 rounded-full" />}>
          <AdminProfile />
        </Suspense>
      </div>
    </header>
  );
}
