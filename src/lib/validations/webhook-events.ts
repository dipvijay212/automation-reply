import { z } from "zod";

import { WEBHOOK_EVENT_STATUSES } from "@/lib/constants/domain";
import { routes } from "@/lib/constants/routes";

export const WEBHOOK_FIELD_LABELS = {
  comments: "Comment",
  live_comments: "Live comment",
  messages: "Message",
  messaging_postbacks: "Button press",
} as const;
export const WEBHOOK_PAGE_SIZE = 50;

const first = (value: unknown) => (Array.isArray(value) ? value[0] : value);
export const webhookListParamsSchema = z.object({
  status: z.preprocess(first, z.enum(WEBHOOK_EVENT_STATUSES).optional()).catch(undefined),
  field: z
    .preprocess(
      first,
      z.enum(["comments", "live_comments", "messages", "messaging_postbacks"]).optional(),
    )
    .catch(undefined),
  page: z.preprocess(first, z.coerce.number().int().min(1).max(100_000)).catch(1),
});
export type WebhookListParams = z.output<typeof webhookListParamsSchema>;

export function webhookListHref(
  params: WebhookListParams,
  overrides: Partial<WebhookListParams> = {},
): string {
  const { status, field, page } = { ...params, ...overrides };
  const search = new URLSearchParams();
  if (status) search.set("status", status);
  if (field) search.set("field", field);
  if (page > 1) search.set("page", String(page));
  const query = search.toString();
  return query ? `${routes.admin.webhookEvents}?${query}` : routes.admin.webhookEvents;
}
