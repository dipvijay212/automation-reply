"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { routes } from "@/lib/constants/routes";
import { createClient } from "@/lib/supabase/client";

/**
 * Keeps open admin tabs in sync with the session: if it ends elsewhere
 * (signed out in another tab, refresh token revoked or expired), redirect to
 * the login page instead of failing on the next action.
 */
export function AuthListener() {
  const router = useRouter();

  useEffect(() => {
    let supabase: ReturnType<typeof createClient>;
    try {
      supabase = createClient();
    } catch {
      return; // Public env not configured; the server-side checks still apply.
    }
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        router.replace(`${routes.login}?reason=session_expired`);
      }
    });
    return () => data.subscription.unsubscribe();
  }, [router]);

  return null;
}
