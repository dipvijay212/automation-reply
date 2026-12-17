import { LinkIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AuthHeading } from "@/components/forms/auth-heading";
import { ResetPasswordForm } from "@/components/forms/reset-password-form";
import { buttonVariants } from "@/components/ui/button";
import { LoadingRegion, Skeleton } from "@/components/ui/skeleton";
import { hasValidRecoveryCookie } from "@/lib/auth/recovery-cookie";
import { routes } from "@/lib/constants/routes";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Choose a new password",
  robots: { index: false, follow: false },
};

/**
 * Server-side gate: the form is only rendered for a visitor who has a session
 * AND a valid recovery cookie issued by /auth/confirm for that same user.
 * The `resetPassword` action re-checks both, so this is not UI-only.
 */
async function ResetGate() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  const allowed = userId ? await hasValidRecoveryCookie(userId) : false;

  if (!allowed) {
    return (
      <div className="flex flex-col items-center gap-4 text-center">
        <span className="flex size-12 items-center justify-center rounded-full bg-warning-soft text-warning">
          <LinkIcon className="size-6" aria-hidden />
        </span>
        <div className="space-y-1">
          <h2 className="text-lg font-semibold">This link has expired</h2>
          <p className="text-sm text-muted">
            Password reset links work once, for a limited time, in the browser where you open them.
            Request a new link to continue.
          </p>
        </div>
        <Link href={routes.forgotPassword} className={buttonVariants({ className: "w-full" })}>
          Request a new link
        </Link>
        <Link
          href={routes.login}
          className={buttonVariants({ variant: "ghost", className: "w-full" })}
        >
          Back to sign in
        </Link>
      </div>
    );
  }

  return <ResetPasswordForm />;
}

export default function ResetPasswordPage() {
  return (
    <>
      <AuthHeading
        title="Choose a new password"
        description="Use a strong password you don't use anywhere else."
      />
      <Suspense
        fallback={
          <LoadingRegion label="Checking your reset link" className="flex flex-col gap-4">
            <Skeleton className="h-16" />
            <Skeleton className="h-10" />
            <Skeleton className="h-16" />
            <Skeleton className="h-11" />
          </LoadingRegion>
        }
      >
        <ResetGate />
      </Suspense>
    </>
  );
}
