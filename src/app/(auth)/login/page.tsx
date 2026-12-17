import type { Metadata } from "next";
import { Suspense } from "react";

import { AuthHeading } from "@/components/forms/auth-heading";
import { AuthNotice } from "@/components/forms/auth-notice";
import { LoginForm } from "@/components/forms/login-form";

export const metadata: Metadata = {
  title: "Sign in",
  robots: { index: false, follow: false },
};

export default function LoginPage() {
  return (
    <>
      <AuthHeading
        title="Welcome back"
        description="Sign in to manage DealKhoj products, links and automations."
      />
      <Suspense fallback={null}>
        <AuthNotice />
      </Suspense>
      <LoginForm />
    </>
  );
}
