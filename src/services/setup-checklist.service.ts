import "server-only";

import { routes } from "@/lib/constants/routes";
import type { InstagramConnection } from "@/services/instagram.service";

export type SetupStep = {
  id: string;
  label: string;
  description: string;
  done: boolean;
  href: string;
};

function isSet(...names: string[]) {
  return names.every((name) => Boolean(process.env[name]?.trim()));
}

/**
 * Onboarding steps derived from real state only: env presence, and the
 * Instagram connection that Meta confirmed.
 */
export function getSetupChecklist(instagram: InstagramConnection): SetupStep[] {
  return [
    {
      id: "supabase",
      label: "Connect Supabase",
      description: "Project URL, publishable key and secret key.",
      done: isSet(
        "NEXT_PUBLIC_SUPABASE_URL",
        "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
        "SUPABASE_SECRET_KEY",
      ),
      href: routes.admin.systemHealth,
    },
    {
      id: "instagram",
      label: "Connect the Instagram account",
      description: "Set up the Meta app, then log in with Instagram.",
      done: instagram.usable,
      href: routes.admin.instagram,
    },
    {
      id: "webhook",
      label: "Subscribe to Instagram comments",
      description: "Meta sends new comments to the webhook Edge Function.",
      done: instagram.usable && instagram.account?.webhook_subscribed_at != null,
      href: routes.admin.instagram,
    },
    {
      id: "cron",
      label: "Set the scheduled jobs secret",
      description: "Shared secret used by Supabase Cron.",
      done: isSet("CRON_SECRET"),
      href: routes.admin.systemHealth,
    },
  ];
}
