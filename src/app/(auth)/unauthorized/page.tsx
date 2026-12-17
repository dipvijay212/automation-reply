import { LogOut, ShieldAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { signOut } from "@/lib/auth/actions";
import { getAuthStatus } from "@/lib/auth/dal";
import { routes } from "@/lib/constants/routes";

export const metadata: Metadata = {
  title: "Access denied",
  robots: { index: false, follow: false },
};

async function SignedInAs() {
  const status = await getAuthStatus();
  if (status.kind === "anonymous") {
    return (
      <Link href={routes.login} className={buttonVariants({ className: "w-full" })}>
        Sign in
      </Link>
    );
  }

  return (
    <div className="flex w-full flex-col gap-3">
      {status.kind === "forbidden" && status.email ? (
        <p className="text-sm text-muted">
          Signed in as <span className="font-medium text-foreground">{status.email}</span>
        </p>
      ) : null}
      <form action={signOut}>
        <Button type="submit" className="w-full">
          <LogOut className="size-4" aria-hidden />
          Sign out and use another account
        </Button>
      </form>
    </div>
  );
}

/** Shown when a signed-in user is not the administrator. */
export default function UnauthorizedPage() {
  return (
    <div className="flex flex-col items-center gap-5 text-center">
      <span className="flex size-14 items-center justify-center rounded-full bg-danger-soft text-danger">
        <ShieldAlert className="size-7" aria-hidden />
      </span>
      <div className="space-y-1.5">
        <h1 className="text-2xl font-semibold tracking-tight">Access denied</h1>
        <p className="text-sm text-muted">
          This account isn&apos;t authorised to use the DealKhoj admin. If you are the owner, make
          sure the account has been provisioned as an administrator.
        </p>
      </div>
      <Suspense fallback={<Skeleton className="h-11 w-full" />}>
        <SignedInAs />
      </Suspense>
      <Link
        href={routes.home}
        className={buttonVariants({ variant: "ghost", className: "w-full" })}
      >
        Go to the public site
      </Link>
    </div>
  );
}
