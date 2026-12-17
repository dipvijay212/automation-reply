import "server-only";

import { connection } from "next/server";

import { CONNECTION_STATES } from "@/lib/instagram/connection-state";
import { SETTING_KEYS } from "@/lib/constants/domain";
import { createPublicClient } from "@/lib/supabase/public";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime, formatNumber } from "@/lib/utils/format";
import { getInstagramConnection } from "@/services/instagram.service";

import type { HealthCheck } from "@/types/domain";

/** True when a variable is present and non-empty. Never returns its value. */
function isSet(name: string): boolean {
  const value = process.env[name];
  return typeof value === "string" && value.trim().length > 0;
}

function configCheck(
  id: string,
  label: string,
  names: string[],
  requiredNow: boolean,
): HealthCheck {
  const missing = names.filter((name) => !isSet(name));
  if (missing.length === 0) return { id, label, state: "ok", detail: "Configured" };
  return {
    id,
    label,
    state: requiredNow ? "error" : "warning",
    detail: `Missing: ${missing.join(", ")}`,
  };
}

/**
 * Checks that the Supabase API is reachable using the public health endpoint
 * of Supabase Auth. Uses only the publishable key.
 */
async function supabaseReachability(): Promise<HealthCheck> {
  const base = { id: "supabase-api", label: "Supabase API reachable" };
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return { ...base, state: "error", detail: "Supabase URL or key not set" };

  const started = performance.now();
  try {
    const response = await fetch(`${url.replace(/\/+$/, "")}/auth/v1/health`, {
      headers: { apikey: key },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    const ms = Math.round(performance.now() - started);
    return response.ok
      ? { ...base, state: "ok", detail: `Responded in ${ms} ms` }
      : { ...base, state: "error", detail: `HTTP ${response.status} after ${ms} ms` };
  } catch {
    return { ...base, state: "error", detail: "No response within 5 seconds" };
  }
}

/**
 * Confirms the migrations are applied by calling the public catalogue
 * function as the anon role (exactly what the shop will do).
 */
async function databaseSchema(): Promise<HealthCheck> {
  const base = { id: "database-schema", label: "Database migrations applied" };
  try {
    const { error } = await createPublicClient().rpc("get_published_products", { p_limit: 1 });
    if (!error) return { ...base, state: "ok", detail: "Public catalogue function is available" };
    return {
      ...base,
      state: "error",
      detail:
        error.code === "PGRST202" ? "Not applied: run the Supabase migrations" : error.message,
    };
  } catch {
    return { ...base, state: "error", detail: "Could not reach the database" };
  }
}

async function instagramAccount(): Promise<HealthCheck> {
  const base = { id: "instagram-account", label: "Instagram account" };
  try {
    const { state, account } = await getInstagramConnection();
    const { label, tone, hint } = CONNECTION_STATES[state];
    if (state !== "connected") {
      return {
        ...base,
        state: tone === "danger" ? "error" : "warning",
        detail: `${label}: ${hint}`,
      };
    }
    return account?.webhook_subscribed_at
      ? { ...base, state: "ok", detail: `@${account.username}, subscribed to comments` }
      : { ...base, state: "warning", detail: `@${account?.username}, not subscribed to comments` };
  } catch {
    return { ...base, state: "error", detail: "Could not load the connection" };
  }
}

/** Cron runs every minute, so due work that waits longer means it isn't running. */
async function messageQueue(): Promise<HealthCheck> {
  const base = { id: "message-queue", label: "Message queue" };
  const supabase = await createClient();
  const late = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const count = { count: "exact", head: true } as const;
  const [jobs, comments, uncertain, account] = await Promise.all([
    supabase
      .from("message_queue")
      .select("id", count)
      .eq("status", "pending")
      .lt("next_attempt_at", late),
    supabase
      .from("webhook_events")
      .select("id", count)
      .eq("status", "queued")
      .lt("next_attempt_at", late),
    supabase.from("message_queue").select("id", count).eq("status", "uncertain"),
    supabase
      .from("instagram_accounts")
      .select("sending_paused_until")
      .eq("is_active", true)
      .maybeSingle(),
  ]);
  if (jobs.error || comments.error || uncertain.error || account.error) {
    return { ...base, state: "error", detail: "Could not load the queue" };
  }
  const pausedUntil = account.data?.sending_paused_until;
  if (pausedUntil && new Date(pausedUntil) > new Date()) {
    return {
      ...base,
      state: "warning",
      detail: `Paused for Meta's rate limit until ${formatDateTime(pausedUntil)}`,
    };
  }
  const waiting = (jobs.count ?? 0) + (comments.count ?? 0);
  if (waiting > 0) {
    return {
      ...base,
      state: "error",
      detail: `${waiting} waiting for more than 10 minutes. Is the Cron job scheduled, or is the hourly limit reached?`,
    };
  }
  return uncertain.count
    ? { ...base, state: "warning", detail: `${uncertain.count} uncertain: review under Messages` }
    : { ...base, state: "ok", detail: "Nothing is stuck" };
}

async function edgeFunctionCalls(): Promise<HealthCheck> {
  const base = { id: "edge-function-calls", label: "Edge Function calls this month" };
  const supabase = await createClient();
  const month = `${new Date().toISOString().slice(0, 7)}-01`;
  const [calls, setting] = await Promise.all([
    // At most 2 callers x 9 functions x 31 days: below the API's 1000 rows.
    supabase.from("edge_function_calls").select("calls, failures, caller").gte("day", month),
    supabase
      .from("settings")
      .select("value")
      .eq("key", SETTING_KEYS.edgeCallsPerMonth)
      .maybeSingle(),
  ]);
  if (calls.error || setting.error) {
    return { ...base, state: "error", detail: "Could not load the calls" };
  }
  const total = calls.data.reduce((sum, row) => sum + row.calls, 0);
  const scheduled = calls.data.reduce((n, row) => n + (row.caller === "cron" ? row.calls : 0), 0);
  const failures = calls.data.reduce((sum, row) => sum + row.failures, 0);
  const limit = Number(setting.data?.value) || 0;
  const of = limit ? ` of ${formatNumber(limit)} in the plan` : "";
  return {
    ...base,
    state: limit && total >= limit ? "error" : limit && total >= limit * 0.8 ? "warning" : "ok",
    detail: `${formatNumber(total)}${of}. ${formatNumber(scheduled)} scheduled, ${formatNumber(failures)} failed`,
  };
}

/** Configuration and connectivity checks for the admin System Health page. */
export async function getSystemHealth(): Promise<HealthCheck[]> {
  await connection();

  const checks: HealthCheck[] = [
    configCheck(
      "supabase-public",
      "Supabase public config",
      ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"],
      true,
    ),
    configCheck("supabase-secret", "Supabase secret key", ["SUPABASE_SECRET_KEY"], true),
    configCheck("admin", "Admin account", ["ADMIN_EMAIL"], true),
    configCheck("site-url", "Public site URL", ["NEXT_PUBLIC_SITE_URL"], false),
    configCheck("cron", "Scheduled jobs secret", ["CRON_SECRET"], false),
  ];

  const [reachability, schema, instagram, queue, calls] = await Promise.all([
    supabaseReachability(),
    databaseSchema(),
    instagramAccount(),
    messageQueue(),
    edgeFunctionCalls(),
  ]);
  checks.splice(1, 0, reachability, schema);
  checks.push(instagram, queue, calls);
  return checks;
}
