import { z } from "zod";

import { QUEUE_STATUSES } from "@/lib/constants/domain";
import { routes } from "@/lib/constants/routes";

export const MESSAGE_PAGE_SIZE = 50;
export const REVIEW_OUTCOMES = ["confirmed_sent", "not_sent", "send_again"] as const;
export type ReviewOutcome = (typeof REVIEW_OUTCOMES)[number];

const first = (value: unknown) => (Array.isArray(value) ? value[0] : value);
export const messageListParamsSchema = z.object({
  status: z.preprocess(first, z.enum(QUEUE_STATUSES).optional()).catch(undefined),
  page: z.preprocess(first, z.coerce.number().int().min(1).max(100_000)).catch(1),
});
export type MessageListParams = z.output<typeof messageListParamsSchema>;

export function messageListHref({ status, page }: Partial<MessageListParams>): string {
  const search = new URLSearchParams();
  if (status) search.set("status", status);
  if (page && page > 1) search.set("page", String(page));
  const query = search.toString();
  return query ? `${routes.admin.messages}?${query}` : routes.admin.messages;
}
