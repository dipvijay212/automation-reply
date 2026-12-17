import "server-only";

import { createClient } from "@/lib/supabase/server";
import { sanitizeEventPayload } from "@/lib/utils/privacy";
import { WEBHOOK_PAGE_SIZE, type WebhookListParams } from "@/lib/validations/webhook-events";
import type { Json, Tables } from "@/types/database";

/** Events stored by the instagram-webhook Edge Function. Read-only here (RLS). */
export type WebhookEventItem = Pick<
  Tables<"webhook_events">,
  | "id"
  | "field"
  | "status"
  | "payload"
  | "last_error"
  | "attempts"
  | "delivery_count"
  | "occurred_at"
  | "received_at"
  | "last_delivered_at"
  | "processed_at"
>;
export type WebhookEventList = {
  rows: WebhookEventItem[];
  total: number;
  page: number;
  pageCount: number;
};

export async function listWebhookEvents(params: WebhookListParams): Promise<WebhookEventList> {
  const supabase = await createClient();
  const from = (params.page - 1) * WEBHOOK_PAGE_SIZE;
  let query = supabase
    .from("webhook_events")
    .select(
      "id, field, status, payload, last_error, attempts, delivery_count, occurred_at, received_at, last_delivered_at, processed_at",
      { count: "exact" },
    )
    .order("received_at", { ascending: false })
    .order("id")
    .range(from, from + WEBHOOK_PAGE_SIZE - 1);
  if (params.status) query = query.eq("status", params.status);
  if (params.field) query = query.eq("field", params.field);

  const { data, error, count } = await query;
  // Past the last page: show the first one.
  if (params.page > 1 && (error?.code === "PGRST103" || data?.length === 0)) {
    return listWebhookEvents({ ...params, page: 1 });
  }
  if (error) throw new Error("Could not load the webhook events.", { cause: error });
  const total = count ?? 0;
  return {
    rows: data.map((row) => ({
      ...row,
      payload: sanitizeEventPayload(row.payload) as NonNullable<Json>,
    })),
    total,
    page: params.page,
    pageCount: Math.max(1, Math.ceil(total / WEBHOOK_PAGE_SIZE)),
  };
}
