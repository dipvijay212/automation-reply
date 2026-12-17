import "server-only";

import { SETTING_KEYS } from "@/lib/constants/domain";
import { createClient } from "@/lib/supabase/server";
import {
  MESSAGE_PAGE_SIZE,
  type MessageListParams,
  type ReviewOutcome,
} from "@/lib/validations/messages";
import type { ActionResult } from "@/types/action";

/** The message queue as the signed-in admin (RLS). Jobs change only through functions. */
const FIELDS = `id, message_type, comment_id, payload, status, attempts, max_attempts, last_error,
  next_attempt_at, expires_at, created_at, completed_at, review_outcome,
  automation:automations!message_queue_automation_id_fkey(id, name)` as const;

async function queryMessages({ status, page }: MessageListParams) {
  const supabase = await createClient();
  const from = (page - 1) * MESSAGE_PAGE_SIZE;
  let query = supabase
    .from("message_queue")
    .select(FIELDS, { count: "exact" })
    .order("created_at", { ascending: false })
    .order("id")
    .range(from, from + MESSAGE_PAGE_SIZE - 1);
  if (status) query = query.eq("status", status);
  return query;
}
export type MessageItem = NonNullable<Awaited<ReturnType<typeof queryMessages>>["data"]>[number];
export type MessageList = { rows: MessageItem[]; total: number; page: number; pageCount: number };

export async function listMessages(params: MessageListParams): Promise<MessageList> {
  const { data, error, count } = await queryMessages(params);
  // Past the last page: show the first one.
  if (params.page > 1 && (error?.code === "PGRST103" || data?.length === 0)) {
    return listMessages({ ...params, page: 1 });
  }
  if (error) throw new Error("Could not load the messages.", { cause: error });
  const total = count ?? 0;
  return {
    rows: data,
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

const BLOCKED: Record<string, string> = {
  reply_window_expired: "It's too late: Meta's deadline for this reply has passed.",
  automations_off: "Automated replies are paused. Switch them on first.",
  disconnected: "Instagram is disconnected.",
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
