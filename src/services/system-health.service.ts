import "server-only";

import { connection } from "next/server";

import { pingCloudinary } from "@/lib/cloudinary/server";
import { SETTING_KEYS } from "@/lib/constants/domain";
import {
  CONNECTION_STATES,
  EXPIRY_WARNING_DAYS,
  daysUntilExpiry,
} from "@/lib/instagram/connection-state";
import { createPublicClient } from "@/lib/supabase/public";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime, formatNumber } from "@/lib/utils/format";
import { getInstagramConnection } from "@/services/instagram.service";
import type { HealthCheck } from "@/types/domain";

export type SystemHealthMetrics = {
  pendingJobs: number;
  processingJobs: number;
  failedJobs: number;
  failedJobs24h: number;
  uncertainJobs: number;
  lastWorkerSuccessAt: string | null;
  lastWebhookAt: string | null;
  lastRateLimitAt: string | null;
  rateLimitPausedUntil: string | null;
};

export type SystemHealthReport = {
  checks: HealthCheck[];
  metrics: SystemHealthMetrics;
};

type CronJobInfo = {
  jobname: string;
  schedule: string;
  last_run_at: string | null;
  last_status: string | null;
};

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
 * Checks that the Supabase Auth API is reachable using only the publishable key.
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
 * Live database connectivity check: queries public catalog RPC as anon and
 * admin health RPC as authenticated admin, measuring round-trip latency.
 */
async function databaseConnectivity(): Promise<{
  check: HealthCheck;
  details: Awaited<ReturnType<typeof loadHealthDetails>> | null;
}> {
  const base = { id: "database-connectivity", label: "Database connectivity & migrations" };
  const started = performance.now();
  try {
    const [anonRes, details] = await Promise.all([
      createPublicClient().rpc("get_published_products", { p_limit: 1 }),
      loadHealthDetails(),
    ]);
    const ms = Math.round(performance.now() - started);
    if (anonRes.error) {
      return {
        check: {
          ...base,
          state: "error",
          detail:
            anonRes.error.code === "PGRST202"
              ? "Migrations not applied: public catalog RPC missing"
              : anonRes.error.message,
        },
        details,
      };
    }
    if (!details) {
      return {
        check: {
          ...base,
          state: "error",
          detail: "Live admin health RPC returned no data (check latest migrations)",
        },
        details: null,
      };
    }
    return {
      check: { ...base, state: "ok", detail: `Connected and verified in ${ms} ms` },
      details,
    };
  } catch (err) {
    return {
      check: {
        ...base,
        state: "error",
        detail: err instanceof Error ? err.message : "Could not reach the database",
      },
      details: null,
    };
  }
}

async function loadHealthDetails() {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_system_health_details");
  if (error || !data[0]) return null;
  return data[0];
}

function webhookStatusCheck(
  account: Awaited<ReturnType<typeof getInstagramConnection>>["account"],
  details: NonNullable<Awaited<ReturnType<typeof loadHealthDetails>>> | null,
): HealthCheck {
  const base = { id: "webhook-status", label: "Webhook status" };
  if (!account) {
    return { ...base, state: "warning", detail: "No Instagram account connected" };
  }
  if (!account.webhook_subscribed_at) {
    return {
      ...base,
      state: "warning",
      detail: `@${account.username} is not subscribed to webhook events`,
    };
  }
  if (!details) {
    return { ...base, state: "error", detail: "Unable to verify webhook events in database" };
  }
  const failures = Number(details.recent_webhook_failures_24h);
  const lastOk = details.last_successful_webhook_at;
  if (failures > 0) {
    return {
      ...base,
      state: "warning",
      detail: `${failures} failed webhook event${failures === 1 ? "" : "s"} in last 24h${
        lastOk ? ` · last accepted ${formatDateTime(lastOk)}` : ""
      }`,
    };
  }
  return {
    ...base,
    state: "ok",
    detail: lastOk
      ? `Subscribed (${account.webhook_fields.join(", ")}) · last event ${formatDateTime(lastOk)}`
      : `Subscribed (${account.webhook_fields.join(", ")}) · awaiting first event`,
  };
}

function queueStatusCheck(
  details: NonNullable<Awaited<ReturnType<typeof loadHealthDetails>>> | null,
): HealthCheck {
  const base = { id: "queue-status", label: "Message queue" };
  if (!details) {
    return { ...base, state: "error", detail: "Could not read live queue state" };
  }
  const stuck = Number(details.stuck_jobs) + Number(details.stuck_events);
  const pending = Number(details.pending_jobs);
  const processing = Number(details.processing_jobs);
  const uncertain = Number(details.uncertain_jobs);
  const failed = Number(details.failed_jobs);

  if (stuck > 0) {
    return {
      ...base,
      state: "error",
      detail: `${stuck} overdue item${stuck === 1 ? "" : "s"} waiting >10 minutes (worker/Cron may be stopped or rate-limited)`,
    };
  }
  if (uncertain > 0) {
    return {
      ...base,
      state: "warning",
      detail: `${uncertain} uncertain job${uncertain === 1 ? "" : "s"} awaiting manual review under Messages`,
    };
  }
  if (Number(details.failed_jobs_24h) > 0) {
    return {
      ...base,
      state: "warning",
      detail: `${details.failed_jobs_24h} failed in last 24h (${failed} total failed, ${pending} pending)`,
    };
  }
  return {
    ...base,
    state: "ok",
    detail: `${pending} pending, ${processing} processing, ${failed} failed`,
  };
}

const EXPECTED_CRON_JOBS = [
  "send-private-reply",
  "poll-instagram-comments",
  "refresh-instagram-token",
  "purge-webhook-events",
];

async function studioHealthCheck(): Promise<HealthCheck> {
  const base = { id: "content-studio", label: "Content Studio publisher & cleanup" };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_studio_health");
  const row = data?.[0];
  if (error || !row) {
    return {
      ...base,
      state: "warning",
      detail: "Content Studio health RPC unavailable (apply latest migrations)",
    };
  }
  const overdue = Number(row.scheduled_due_overdue ?? 0);
  const stuck = Number(row.processing_stuck ?? 0);
  const failed = Number(row.failed_count ?? 0);
  const unknown = Number(row.unknown_count ?? 0);
  const mb = (Number(row.staging_bytes ?? 0) / (1024 * 1024)).toFixed(1);
  const summary = `${row.studio_enabled ? "Active" : "Paused"} · ${mb} MB staged (${row.staging_videos} videos) · ${row.cleanup_due_count} cleanup due · ${row.manual_cleanup_count} awaiting manual cleanup`;

  if (stuck > 0 || overdue > 0) {
    return {
      ...base,
      state: "error",
      detail: `${overdue} overdue, ${stuck} stuck · ${summary}`,
    };
  }
  if (!row.studio_enabled || failed > 0 || unknown > 0) {
    return {
      ...base,
      state: "warning",
      detail: `${failed} failed, ${unknown} unknown · ${summary}`,
    };
  }
  return { ...base, state: "ok", detail: summary };
}

function cronStatusCheck(
  details: NonNullable<Awaited<ReturnType<typeof loadHealthDetails>>> | null,
): HealthCheck {
  const base = { id: "cron-status", label: "Cron jobs" };
  if (!details) {
    return { ...base, state: "error", detail: "Could not check Cron status" };
  }
  if (!details.cron_available) {
    return {
      ...base,
      state: "warning",
      detail:
        "pg_cron catalog is not accessible from this role or Cron is not enabled — verify Integrations → Cron in Supabase",
    };
  }
  const jobs = Array.isArray(details.cron_jobs) ? (details.cron_jobs as CronJobInfo[]) : [];
  const missing = EXPECTED_CRON_JOBS.filter((name) => !jobs.some((j) => j.jobname === name));
  if (missing.length > 0) {
    return {
      ...base,
      state: "warning",
      detail: `Missing scheduled jobs: ${missing.join(", ")} (run private.schedule_jobs)`,
    };
  }
  const failed = jobs.filter((j) => j.last_status && j.last_status.toLowerCase() === "failed");
  if (failed.length > 0) {
    return {
      ...base,
      state: "error",
      detail: `Last Cron run failed for: ${failed.map((j) => j.jobname).join(", ")}`,
    };
  }
  const latestRun = jobs
    .map((j) => j.last_run_at)
    .filter((d): d is string => Boolean(d))
    .sort()
    .at(-1);
  return {
    ...base,
    state: "ok",
    detail: latestRun
      ? `All ${EXPECTED_CRON_JOBS.length} jobs scheduled · latest run ${formatDateTime(latestRun)}`
      : `All ${EXPECTED_CRON_JOBS.length} jobs scheduled (no run history recorded yet)`,
  };
}

function workerStatusCheck(
  details: NonNullable<Awaited<ReturnType<typeof loadHealthDetails>>> | null,
): HealthCheck {
  const base = { id: "worker-execution", label: "Worker execution" };
  if (!details) {
    return { ...base, state: "error", detail: "Could not verify worker execution" };
  }
  const lastSuccess = details.last_worker_success_at;
  const stuck = Number(details.stuck_jobs) + Number(details.stuck_events);
  if (stuck > 0) {
    return {
      ...base,
      state: "error",
      detail: `${stuck} due item${stuck === 1 ? "" : "s"} overdue${
        lastSuccess ? ` · last success ${formatDateTime(lastSuccess)}` : ""
      }`,
    };
  }
  if (!lastSuccess) {
    return {
      ...base,
      state: "warning",
      detail: "No successful automated reply recorded yet",
    };
  }
  return {
    ...base,
    state: "ok",
    detail: `Last successful send ${formatDateTime(lastSuccess)}`,
  };
}

function instagramTokenCheck(
  conn: Awaited<ReturnType<typeof getInstagramConnection>>,
): HealthCheck {
  const base = { id: "instagram-token", label: "Instagram token & connection" };
  const { state, account } = conn;
  const { label, tone, hint } = CONNECTION_STATES[state];
  if (!account) {
    return { ...base, state: "warning", detail: "Disconnected: no account connected" };
  }
  if (state !== "connected") {
    return {
      ...base,
      state: tone === "danger" ? "error" : "warning",
      detail: `${label}: ${hint}`,
    };
  }
  const days = daysUntilExpiry(account.token_expires_at);
  if (days !== null && days <= EXPIRY_WARNING_DAYS) {
    return {
      ...base,
      state: "warning",
      detail: `@${account.username} token expires in ${days} day${days === 1 ? "" : "s"}`,
    };
  }
  return {
    ...base,
    state: "ok",
    detail: `@${account.username} · valid${days !== null ? ` (${days} days left)` : ""}`,
  };
}

async function rateLimitCheck(
  account: Awaited<ReturnType<typeof getInstagramConnection>>["account"],
  details: NonNullable<Awaited<ReturnType<typeof loadHealthDetails>>> | null,
): Promise<{ check: HealthCheck; pausedUntil: string | null }> {
  const base = { id: "rate-limit-status", label: "Rate-limit status" };
  const pausedUntil = account?.sending_paused_until ?? null;
  if (pausedUntil && new Date(pausedUntil) > new Date()) {
    return {
      pausedUntil,
      check: {
        ...base,
        state: "warning",
        detail: `Sending paused by Meta rate limit until ${formatDateTime(pausedUntil)}`,
      },
    };
  }

  let syncRetryAt: string | null = null;
  if (account) {
    const supabase = await createClient();
    const { data } = await supabase
      .from("instagram_media_sync")
      .select("retry_at")
      .eq("instagram_account_id", account.id)
      .maybeSingle();
    if (data?.retry_at && new Date(data.retry_at) > new Date()) syncRetryAt = data.retry_at;
  }
  if (syncRetryAt) {
    return {
      pausedUntil: syncRetryAt,
      check: {
        ...base,
        state: "warning",
        detail: `Media sync rate-limited until ${formatDateTime(syncRetryAt)}`,
      },
    };
  }

  if (details?.last_rate_limit_at) {
    return {
      pausedUntil: null,
      check: {
        ...base,
        state: "ok",
        detail: `No active pause · last rate limit ${formatDateTime(details.last_rate_limit_at)}`,
      },
    };
  }

  return {
    pausedUntil: null,
    check: { ...base, state: "ok", detail: "No rate limits recorded" },
  };
}

async function edgeFunctionCalls(): Promise<HealthCheck> {
  const base = { id: "edge-function-calls", label: "Edge Function calls this month" };
  const supabase = await createClient();
  const month = `${new Date().toISOString().slice(0, 7)}-01`;
  const [calls, setting] = await Promise.all([
    supabase.from("edge_function_calls").select("calls, failures, caller").gte("day", month),
    supabase
      .from("settings")
      .select("value")
      .eq("key", SETTING_KEYS.edgeCallsPerMonth)
      .maybeSingle(),
  ]);
  if (calls.error || setting.error) {
    return { ...base, state: "error", detail: "Could not load Edge Function call counts" };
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

async function storageUsageCheck(): Promise<HealthCheck> {
  const base = { id: "supabase-storage", label: "Supabase storage usage" };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_storage_health");
  const row = data?.[0];
  if (error || !row) {
    return {
      ...base,
      state: "warning",
      detail: "Storage telemetry unavailable (check latest migrations)",
    };
  }
  const bytes = Number(row.tracked_bytes ?? 0);
  const mb = bytes / (1024 * 1024);
  const limitMb = Number(row.storage_limit_mb ?? 1000);
  const pct = limitMb > 0 ? Math.round((mb / limitMb) * 100) : 0;
  const files = Number(row.bucket_files ?? 0);
  const pending = Number(row.pending_images ?? 0);
  const detail = `${mb.toFixed(1)} MB of ${formatNumber(limitMb)} MB (${pct}%) · ${formatNumber(files)} file${files === 1 ? "" : "s"}${
    pending > 0 ? ` · ${formatNumber(pending)} pending upload${pending === 1 ? "" : "s"}` : ""
  }`;
  if (limitMb > 0 && mb >= limitMb) return { ...base, state: "error", detail };
  if (limitMb > 0 && mb >= limitMb * 0.8) return { ...base, state: "warning", detail };
  return { ...base, state: "ok", detail };
}

/** Configuration and live connectivity checks for the admin System Health page. */
export async function getSystemHealthReport(): Promise<SystemHealthReport> {
  await connection();

  const configChecks: HealthCheck[] = [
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
    configCheck(
      "cloudinary",
      "Cloudinary product images",
      ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"],
      true,
    ),
  ];

  const [reachability, dbRes, igConn, callsCheck, storageCheck, cloudinaryPing, studioCheck] =
    await Promise.all([
      supabaseReachability(),
      databaseConnectivity(),
      getInstagramConnection().catch(() => ({
        state: "disconnected" as const,
        usable: false,
        account: null,
      })),
      edgeFunctionCalls(),
      storageUsageCheck(),
      pingCloudinary(),
      studioHealthCheck(),
    ]);

  const cloudinaryCheck: HealthCheck = {
    id: "cloudinary-connection",
    label: "Cloudinary connection",
    state: cloudinaryPing.ok ? "ok" : "error",
    detail: cloudinaryPing.detail,
  };

  const details = dbRes.details;
  const rateLimit = await rateLimitCheck(igConn.account, details);

  const checks: HealthCheck[] = [
    dbRes.check,
    reachability,
    cloudinaryCheck,
    instagramTokenCheck(igConn),
    webhookStatusCheck(igConn.account, details),
    queueStatusCheck(details),
    cronStatusCheck(details),
    workerStatusCheck(details),
    rateLimit.check,
    studioCheck,
    callsCheck,
    storageCheck,
    ...configChecks,
  ];

  const metrics: SystemHealthMetrics = {
    pendingJobs: Number(details?.pending_jobs ?? 0),
    processingJobs: Number(details?.processing_jobs ?? 0),
    failedJobs: Number(details?.failed_jobs ?? 0),
    failedJobs24h: Number(details?.failed_jobs_24h ?? 0),
    uncertainJobs: Number(details?.uncertain_jobs ?? 0),
    lastWorkerSuccessAt: details?.last_worker_success_at ?? null,
    lastWebhookAt: details?.last_successful_webhook_at ?? details?.last_webhook_at ?? null,
    lastRateLimitAt: details?.last_rate_limit_at ?? null,
    rateLimitPausedUntil: rateLimit.pausedUntil,
  };

  return { checks, metrics };
}

/** Backwards-compatible wrapper returning only the checks list. */
export async function getSystemHealth(): Promise<HealthCheck[]> {
  return (await getSystemHealthReport()).checks;
}
