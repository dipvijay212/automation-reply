import "server-only";

import { NON_RETRYABLE_FAILURE_REASONS, SETTING_KEYS } from "@/lib/constants/domain";
import { postgrestIlikePattern } from "@/lib/utils/postgrest";
import { createClient } from "@/lib/supabase/server";
import {
  MESSAGE_PAGE_SIZE,
  type MessageListParams,
  type ReviewOutcome,
} from "@/lib/validations/messages";
import type { ActionResult } from "@/types/action";
import type { Json } from "@/types/database";

/** The message queue as the signed-in admin (RLS). Jobs change only through functions. */
const FIELDS = `id, message_type, comment_id, matched_keyword, payload, idempotency_key, status,
  attempts, max_attempts, reason_code, last_error, meta_message_id, next_attempt_at, expires_at,
  created_at, completed_at, review_outcome, reviewed_at,
  product:products!message_queue_product_id_fkey(id, name, product_code),
  automation:automations!message_queue_automation_id_fkey(
    id, name, trigger_keywords,
    reel:instagram_reels!automations_reel_id_fkey(id, caption, permalink, ig_media_id)
  )` as const;

export type MessageAttemptLog = {
  id: string;
  created_at: string;
  status: string;
  error_code: string | null;
  error_message: string | null;
  details: Record<string, unknown> | null;
};

/** Strips any customer/secret keys defensively from log metadata before display. */
function sanitizeLogDetails(raw: Json | null): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const redact = (obj: Record<string, unknown>): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (/token|secret|password|authorization|cookie|username|from_id/i.test(k)) continue;
      if (v && typeof v === "object" && !Array.isArray(v)) {
        out[k] = redact(v as Record<string, unknown>);
      } else {
        out[k] = v;
      }
    }
    return out;
  };
  return redact(raw as Record<string, unknown>);
}

async function queryMessages({ q, status, type, product, page }: MessageListParams) {
  const supabase = await createClient();
  const from = (page - 1) * MESSAGE_PAGE_SIZE;
  let query = supabase
    .from("message_queue")
    .select(FIELDS, { count: "exact" })
    .order("created_at", { ascending: false })
    .order("id")
    .range(from, from + MESSAGE_PAGE_SIZE - 1);
  if (status) query = query.eq("status", status);
  if (type) query = query.eq("message_type", type);
  if (product) query = query.eq("product_id", product);
  if (q) {
    const pattern = postgrestIlikePattern(q);
    query = query.or(
      `comment_id.ilike.${pattern},meta_message_id.ilike.${pattern},matched_keyword.ilike.${pattern},last_error.ilike.${pattern}`,
    );
  }
  return query;
}

type RawMessageItem = NonNullable<Awaited<ReturnType<typeof queryMessages>>["data"]>[number];
export type MessageItem = RawMessageItem & { logs: MessageAttemptLog[] };
export type MessageList = { rows: MessageItem[]; total: number; page: number; pageCount: number };

export type MessageProductOption = { id: string; name: string; product_code: string };

export async function listMessageProductOptions(): Promise<MessageProductOption[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("products")
    .select("id, name, product_code")
    .order("name")
    .limit(500);
  if (error) throw new Error("Could not load products.", { cause: error });
  return data;
}

export async function listMessages(params: MessageListParams): Promise<MessageList> {
  const { data, error, count } = await queryMessages(params);
  // Past the last page: show the first one.
  if (params.page > 1 && (error?.code === "PGRST103" || data?.length === 0)) {
    return listMessages({ ...params, page: 1 });
  }
  if (error) throw new Error("Could not load the messages.", { cause: error });

  const ids = data.map((row) => row.id);
  const logsByJob = new Map<string, MessageAttemptLog[]>();
  if (ids.length > 0) {
    const supabase = await createClient();
    const { data: logs, error: logsError } = await supabase
      .from("message_logs")
      .select("id, message_queue_id, created_at, status, error_code, error_message, details")
      .in("message_queue_id", ids)
      .order("created_at", { ascending: false })
      .limit(500);
    if (logsError) throw new Error("Could not load message attempt logs.", { cause: logsError });
    for (const log of logs) {
      if (!log.message_queue_id) continue;
      const list = logsByJob.get(log.message_queue_id) ?? [];
      list.push({
        id: log.id,
        created_at: log.created_at,
        status: log.status,
        error_code: log.error_code,
        error_message: log.error_message,
        details: sanitizeLogDetails(log.details),
      });
      logsByJob.set(log.message_queue_id, list);
    }
  }

  const total = count ?? 0;
  return {
    rows: data.map((row) => ({ ...row, logs: logsByJob.get(row.id) ?? [] })),
    total,
    page: params.page,
    pageCount: Math.max(1, Math.ceil(total / MESSAGE_PAGE_SIZE)),
  };
}

export async function countUncertain(): Promise<number> {
  const supabase = await createClient();
  const { count, error } = await supabase
    .from("message_queue")
    .select("id", { count: "exact", head: true })
    .eq("status", "uncertain");
  if (error) throw new Error("Could not load the messages.", { cause: error });
  return count ?? 0;
}

/** Whether a failed job is eligible for safe manual retry (uncertain jobs are never eligible here). */
export function retryIneligibilityReason(
  job: Pick<MessageItem, "status" | "reason_code" | "attempts" | "expires_at">,
  now: Date = new Date(),
): string | null {
  if (job.status !== "failed") return null;
  if (
    job.reason_code &&
    (NON_RETRYABLE_FAILURE_REASONS as readonly string[]).includes(job.reason_code)
  ) {
    return "Permanent failure cannot be retried.";
  }
  if (job.attempts >= 10) return "Maximum safety cap of 10 attempts reached.";
  if (job.expires_at && new Date(job.expires_at) <= now) {
    return "Meta's reply window has expired.";
  }
  return null;
}

const BLOCKED: Record<string, string> = {
  reply_window_expired: "It's too late: Meta's deadline for this reply has passed.",
  automations_off: "Automated replies are paused. Switch them on first.",
  disconnected: "Instagram is disconnected.",
  invalid_connection: "The Instagram connection isn't usable. Check or reconnect it first.",
  automation_inactive: "Its automation is paused or was deleted.",
  product_inactive: "Its product is inactive.",
  dm_not_approved: "Its affiliate link isn't approved for Instagram DM any more.",
  too_many_attempts: "It was already tried too often.",
};
const DONE: Record<ReviewOutcome, string> = {
  confirmed_sent: "Marked as sent.",
  not_sent: "Marked as not sent.",
  send_again: "Waiting to be sent again, within about a minute.",
};

export async function reviewMessage(id: string, outcome: ReviewOutcome): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("review_message", { p_id: id, p_outcome: outcome });
  if (!error) return { ok: true, data: undefined, message: DONE[outcome] };
  if (error.code === "DK030") return { ok: false, error: "This message was already reviewed." };
  if (error.code === "DK031") {
    return { ok: false, error: BLOCKED[error.details ?? ""] ?? "It may not be sent any more." };
  }
  console.error("[messages] review", error.message);
  return { ok: false, error: "Could not save the review. Try again." };
}

export async function retryFailedMessage(id: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("retry_failed_message", { p_id: id });
  if (!error) {
    return { ok: true, data: undefined, message: "Queued for retry. Worker will attempt soon." };
  }
  if (error.code === "DK030") {
    return { ok: false, error: "Only failed jobs can be retried." };
  }
  if (error.code === "DK032") {
    return { ok: false, error: "This failure is permanent and cannot be retried safely." };
  }
  if (error.code === "DK031") {
    return { ok: false, error: BLOCKED[error.details ?? ""] ?? "This job cannot be retried right now." };
  }
  console.error("[messages] retry", error.message);
  return { ok: false, error: "Could not queue the retry. Try again." };
}

/** The main switch. Off also cancels everything that waits (database trigger). */
export async function setAutomationsSwitch(on: boolean): Promise<ActionResult> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("settings")
    .update({ value: on })
    .eq("key", SETTING_KEYS.automationsEnabled)
    .select("key");
  if (error?.code === "DK020") {
    return {
      ok: false,
      error: "Finish the test workflow on the Instagram page first: one test reply must work.",
    };
  }
  if (error || data.length === 0) {
    if (error) console.error("[messages] main switch", error.message);
    return { ok: false, error: "Could not change the switch. Try again." };
  }
  return {
    ok: true,
    data: undefined,
    message: on
      ? "Automated replies are on."
      : "Everything is paused. Waiting replies were cancelled.",
  };
}
