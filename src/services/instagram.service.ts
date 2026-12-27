import "server-only";

import { FunctionsHttpError } from "@supabase/supabase-js";
import { cache } from "react";
import { connection } from "next/server";

import { connectionState } from "@/lib/instagram/connection-state";
import { createClient } from "@/lib/supabase/server";
import { maskHandle } from "@/lib/utils/privacy";
import type { ActionResult } from "@/types/action";
import type { Json } from "@/types/database";

/**
 * Reads the Instagram connection as the signed-in admin (RLS). Calls to Meta
 * happen only in the Edge Functions: the access token never reaches this app.
 */

export const getInstagramConnection = cache(async () => {
  await connection();
  const supabase = await createClient();
  const { data: account, error } = await supabase
    .from("instagram_accounts")
    .select("*")
    .eq("is_active", true)
    .order("connected_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("Could not load the Instagram account.", { cause: error });

  return { ...connectionState(account), account };
});
export type InstagramConnection = Awaited<ReturnType<typeof getInstagramConnection>>;

export type InstagramComment = {
  id: string;
  username: string | null;
  text: string | null;
  status: string;
  note: string | null;
  signedWith: string | null;
  receivedAt: string;
};

export type InstagramDiagnostics = {
  mediaSync: {
    status: string;
    startedAt: string;
    finishedAt: string | null;
    lastCompletedAt: string | null;
    fetchedCount: number;
    missingCount: number;
    error: string | null;
    retryAt: string | null;
  } | null;
  lastWebhook: {
    receivedAt: string;
    field: string | null;
    status: string;
    signedWith: string | null;
  } | null;
  lastApiError: {
    source: string;
    message: string;
    occurredAt: string | null;
  } | null;
  recentLogs: {
    id: string;
    messageType: string;
    status: string;
    reasonCode: string | null;
    lastError: string | null;
    createdAt: string;
  }[];
};

export async function getInstagramDiagnostics(accountId: string): Promise<InstagramDiagnostics> {
  const supabase = await createClient();
  const [accountRes, syncRes, webhookRes, logErrorRes, queueRes] = await Promise.all([
    supabase
      .from("instagram_accounts")
      .select("health_error, permission_error, last_checked_at")
      .eq("id", accountId)
      .maybeSingle(),
    supabase
      .from("instagram_media_sync")
      .select(
        "status, started_at, finished_at, last_completed_at, fetched_count, missing_count, error, retry_at",
      )
      .eq("instagram_account_id", accountId)
      .maybeSingle(),
    supabase
      .from("webhook_events")
      .select("received_at, field, status, payload")
      .eq("instagram_account_id", accountId)
      .eq("signature_valid", true)
      .in("status", ["received", "queued", "processed"])
      .order("received_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("message_logs")
      .select("error_message, created_at")
      .eq("instagram_account_id", accountId)
      .eq("status", "failed")
      .not("error_message", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("message_queue")
      .select("id, message_type, status, reason_code, last_error, created_at")
      .eq("instagram_account_id", accountId)
      .order("created_at", { ascending: false })
      .limit(5),
  ]);

  const err =
    accountRes.error ?? syncRes.error ?? webhookRes.error ?? logErrorRes.error ?? queueRes.error;
  if (err) throw new Error("Could not load Instagram diagnostics.", { cause: err });

  const candidates: { source: string; message: string; occurredAt: string | null; ts: number }[] =
    [];
  if (accountRes.data?.health_error) {
    candidates.push({
      source: "Account health check",
      message: accountRes.data.health_error,
      occurredAt: accountRes.data.last_checked_at,
      ts: accountRes.data.last_checked_at ? Date.parse(accountRes.data.last_checked_at) : 0,
    });
  }
  if (accountRes.data?.permission_error) {
    candidates.push({
      source: "Permissions",
      message: accountRes.data.permission_error,
      occurredAt: accountRes.data.last_checked_at,
      ts: accountRes.data.last_checked_at ? Date.parse(accountRes.data.last_checked_at) : 0,
    });
  }
  if (syncRes.data?.error) {
    const at = syncRes.data.finished_at ?? syncRes.data.started_at;
    candidates.push({
      source: "Media sync",
      message: syncRes.data.error,
      occurredAt: at,
      ts: Date.parse(at),
    });
  }
  if (logErrorRes.data?.error_message) {
    candidates.push({
      source: "Messaging API",
      message: logErrorRes.data.error_message,
      occurredAt: logErrorRes.data.created_at,
      ts: Date.parse(logErrorRes.data.created_at),
    });
  }
  candidates.sort((a, b) => b.ts - a.ts);
  const topError = candidates[0] ?? null;

  return {
    mediaSync: syncRes.data
      ? {
          status: syncRes.data.status,
          startedAt: syncRes.data.started_at,
          finishedAt: syncRes.data.finished_at,
          lastCompletedAt: syncRes.data.last_completed_at,
          fetchedCount: syncRes.data.fetched_count,
          missingCount: syncRes.data.missing_count,
          error: syncRes.data.error,
          retryAt: syncRes.data.retry_at,
        }
      : null,
    lastWebhook: webhookRes.data
      ? {
          receivedAt: webhookRes.data.received_at,
          field: webhookRes.data.field,
          status: webhookRes.data.status,
          signedWith: text(field(webhookRes.data.payload, "signed_with")),
        }
      : null,
    lastApiError: topError
      ? { source: topError.source, message: topError.message, occurredAt: topError.occurredAt }
      : null,
    recentLogs: (queueRes.data ?? []).map((row) => ({
      id: row.id,
      messageType: row.message_type,
      status: row.status,
      reasonCode: row.reason_code,
      lastError: row.last_error,
      createdAt: row.created_at,
    })),
  };
}

/** Progress of the test workflow, from what Meta confirmed or sent. */
export async function getInstagramWorkflow(accountId: string) {
  const supabase = await createClient();
  const [reel, events, sent] = await Promise.all([
    supabase
      .from("instagram_reels")
      .select("permalink, caption, published_at")
      .eq("instagram_account_id", accountId)
      .order("last_synced_at", { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle(),
    // Includes ignored events without an account, such as dashboard tests.
    supabase
      .from("webhook_events")
      .select("id, status, last_error, payload, received_at")
      .eq("field", "comments")
      .or(`instagram_account_id.eq.${accountId},instagram_account_id.is.null`)
      .order("received_at", { ascending: false })
      .limit(10),
    supabase
      .from("instagram_test_replies")
      .select("status, message_id, error_message, updated_at")
      .eq("instagram_account_id", accountId)
      .order("updated_at", { ascending: false })
      .limit(10),
  ]);
  const error = reel.error ?? events.error ?? sent.error;
  if (error) throw new Error("Could not load the Instagram test workflow.", { cause: error });

  const replies = sent.data ?? [];
  return {
    reel: reel.data,
    comments: (events.data ?? []).map((event): InstagramComment => {
      const value = field(event.payload, "value");
      return {
        id: event.id,
        username: maskHandle(text(field(field(value, "from"), "username"))),
        text: text(field(value, "text")),
        status: event.status,
        note: event.last_error,
        signedWith: text(field(event.payload, "signed_with")),
        receivedAt: event.received_at,
      };
    }),
    sentReply: replies.find((reply) => reply.status === "sent") ?? null,
    lastReply: replies[0] ?? null,
  };
}

const field = (value: Json | undefined, key: string): Json | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? value[key] : undefined;
const text = (value: Json | undefined) => (typeof value === "string" ? value : null);

export type InstagramFunction =
  | "instagram-connect"
  | "instagram-account-status"
  | "instagram-disconnect"
  | "refresh-instagram-token"
  | "instagram-test-reply"
  | "sync-instagram-media"
  | "publish-scheduled-reels";

/** Calls an admin-only Edge Function with the admin's session. */
export async function callInstagramFunction<T>(
  name: InstagramFunction,
  body: Record<string, string>,
): Promise<ActionResult<T>> {
  const supabase = await createClient();
  const { data: session } = await supabase.auth.getSession();
  if (!session.session) return { ok: false, error: "Your session has expired. Sign in again." };

  const { data, error } = await supabase.functions.invoke(name, {
    body,
    headers: { Authorization: `Bearer ${session.session.access_token}` },
  });
  if (!error) return data as ActionResult<T>;

  if (error instanceof FunctionsHttpError) {
    const response = error.context as Response;
    const answer = (await response.json().catch(() => null)) as { error?: unknown } | null;
    if (typeof answer?.error === "string") return { ok: false, error: answer.error };
    if (response.status === 404) {
      return { ok: false, error: `The ${name} Edge Function isn't deployed yet.` };
    }
    return { ok: false, error: `The ${name} Edge Function answered HTTP ${response.status}.` };
  }
  console.error(`[instagram] ${name}`, error instanceof Error ? error.message : "unknown");
  return { ok: false, error: `Couldn't reach the ${name} Edge Function.` };
}
