"use client";

import { useSearchParams } from "next/navigation";

import { Alert, type AlertTone } from "@/components/ui/alert";

const NOTICES: Record<string, { tone: AlertTone; title: string; body?: string }> = {
  session_expired: {
    tone: "warning",
    title: "Your session has expired",
    body: "Please sign in again to continue.",
  },
  signed_out: { tone: "info", title: "You have been signed out" },
  password_updated: {
    tone: "success",
    title: "Password updated",
    body: "All sessions were signed out. Sign in with your new password.",
  },
  link_expired: {
    tone: "warning",
    title: "That reset link has expired",
    body: "Reset links are valid for a limited time. Request a new one below.",
  },
  link_invalid: {
    tone: "danger",
    title: "That reset link is invalid",
    body: "It may have been used already. Request a new one below.",
  },
};

/** Banner for `?reason=` / `?error=` set by redirects. Render inside `<Suspense>`. */
export function AuthNotice() {
  const params = useSearchParams();
  const key = params.get("reason") ?? params.get("error");
  const notice = key ? NOTICES[key] : undefined;
  if (!notice) return null;
  return (
    <Alert tone={notice.tone} title={notice.title} className="mb-5">
      {notice.body}
    </Alert>
  );
}
