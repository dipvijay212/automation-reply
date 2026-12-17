import "server-only";

import { createClient } from "@supabase/supabase-js";

import { getPublicEnv } from "@/lib/env/client";
import type { Database } from "@/types/database";

/**
 * Anonymous Supabase client with no cookies or session: acts as the `anon`
 * role. Safe inside `"use cache"` functions because its output does not
 * depend on the visitor. Can only call the public RPC functions.
 */
export function createPublicClient() {
  const env = getPublicEnv();
  return createClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
  );
}
