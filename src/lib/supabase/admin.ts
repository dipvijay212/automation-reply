import "server-only";

import { createClient } from "@supabase/supabase-js";

import { getPublicEnv } from "@/lib/env/client";
import { getServerEnv } from "@/lib/env/server";
import type { Database } from "@/types/database";

/**
 * Privileged Supabase client using the secret (service role) key.
 * BYPASSES Row Level Security. Use only in trusted server code such as
 * webhooks and scheduled jobs, after verifying the caller yourself.
 */
export function createAdminClient() {
  const { NEXT_PUBLIC_SUPABASE_URL } = getPublicEnv();
  const { SUPABASE_SECRET_KEY } = getServerEnv();

  return createClient<Database>(NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
