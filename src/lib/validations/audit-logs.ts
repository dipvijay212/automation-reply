import { z } from "zod";

import { AUDIT_ACTOR_TYPES } from "@/lib/constants/domain";
import { routes } from "@/lib/constants/routes";

export const AUDIT_PAGE_SIZE = 50;

export const AUDIT_TABLE_OPTIONS = [
  "products",
  "product_images",
  "affiliate_links",
  "automations",
  "instagram_accounts",
  "message_queue",
  "webhook_events",
  "settings",
  "affiliate_earnings",
  "profiles",
] as const;

const first = (value: unknown) => {
  const single = Array.isArray(value) ? value[0] : value;
  return typeof single === "string" && single.trim() === "" ? undefined : single;
};

export const auditListParamsSchema = z.object({
  q: z.preprocess(first, z.string().trim().max(100).optional()).catch(undefined),
  table: z.preprocess(first, z.enum(AUDIT_TABLE_OPTIONS).optional()).catch(undefined),
  actor: z.preprocess(first, z.enum(AUDIT_ACTOR_TYPES).optional()).catch(undefined),
  action: z
    .preprocess(first, z.string().trim().regex(/^[a-z_]+(\.[a-z_]+)?$/).optional())
    .catch(undefined),
  page: z.preprocess(first, z.coerce.number().int().min(1).max(100_000)).catch(1),
});
export type AuditListParams = z.output<typeof auditListParamsSchema>;

export function auditListHref(params: Partial<AuditListParams>): string {
  const search = new URLSearchParams();
  if (params.q) search.set("q", params.q);
  if (params.table) search.set("table", params.table);
  if (params.actor) search.set("actor", params.actor);
  if (params.action) search.set("action", params.action);
  if (params.page && params.page > 1) search.set("page", String(params.page));
  const query = search.toString();
  return query ? `${routes.admin.auditLogs}?${query}` : routes.admin.auditLogs;
}

