import type { Metadata } from "next";
import { Suspense } from "react";

import { AuthHeading } from "@/components/forms/auth-heading";
import { AuthNotice } from "@/components/forms/auth-notice";
import { ForgotPasswordForm } from "@/components/forms/forgot-password-form";

export const metadata: Metadata = {
  title: "Forgot password",
  robots: { index: false, follow: false },
};

export default function ForgotPasswordPage() {
  return (
    <>
      <AuthHeading
        title="Reset your password"
        description="Enter the admin email address and we'll send you a secure link to choose a new password."
      />
      <Suspense fallback={null}>
        <AuthNotice />
      </Suspense>
      <ForgotPasswordForm />
    </>
  );
}
