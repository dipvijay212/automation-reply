import { z } from "zod";

import { QUEUE_MESSAGE_TYPES, QUEUE_STATUSES } from "@/lib/constants/domain";
import { routes } from "@/lib/constants/routes";

export const MESSAGE_PAGE_SIZE = 50;
export const REVIEW_OUTCOMES = ["confirmed_sent", "not_sent", "send_again"] as const;
export type ReviewOutcome = (typeof REVIEW_OUTCOMES)[number];

const first = (value: unknown) => {
  const single = Array.isArray(value) ? value[0] : value;
  return typeof single === "string" && single.trim() === "" ? undefined : single;
};

export const messageListParamsSchema = z.object({
  q: z.preprocess(first, z.string().trim().max(100).optional()).catch(undefined),
  status: z.preprocess(first, z.enum(QUEUE_STATUSES).optional()).catch(undefined),
  type: z.preprocess(first, z.enum(QUEUE_MESSAGE_TYPES).optional()).catch(undefined),
  product: z.preprocess(first, z.uuid().optional()).catch(undefined),
  page: z.preprocess(first, z.coerce.number().int().min(1).max(100_000)).catch(1),
});
export type MessageListParams = z.output<typeof messageListParamsSchema>;

export function messageListHref({
  q,
  status,
  type,
  product,
  page,
}: Partial<MessageListParams>): string {
  const search = new URLSearchParams();
  if (q) search.set("q", q);
  if (status) search.set("status", status);
  if (type) search.set("type", type);
  if (product) search.set("product", product);
  if (page && page > 1) search.set("page", String(page));
  const query = search.toString();
  return query ? `${routes.admin.messages}?${query}` : routes.admin.messages;
}
