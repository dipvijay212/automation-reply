import "server-only";

import { createClient } from "@/lib/supabase/server";
import { postgrestIlikePattern } from "@/lib/utils/postgrest";
import { sanitizeAuditSnapshot } from "@/lib/utils/privacy";
import { AUDIT_PAGE_SIZE, type AuditListParams } from "@/lib/validations/audit-logs";
import type { Json } from "@/types/database";
import type { AuditLog } from "@/types/domain";

export type AuditLogItem = AuditLog;
export type AuditLogList = {
  rows: AuditLogItem[];
  total: number;
  page: number;
  pageCount: number;
};

export async function listAuditLogs(params: AuditListParams): Promise<AuditLogList> {
  const supabase = await createClient();
  const from = (params.page - 1) * AUDIT_PAGE_SIZE;
  let query = supabase
    .from("audit_logs")
    .select("*", { count: "exact" })
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(from, from + AUDIT_PAGE_SIZE - 1);

  if (params.table) query = query.eq("table_name", params.table);
  if (params.actor) query = query.eq("actor_type", params.actor);
  if (params.action) query = query.eq("action", params.action);
  if (params.q) {
    const pattern = postgrestIlikePattern(params.q);
    query = query.or(
      `action.ilike.${pattern},table_name.ilike.${pattern},record_id.ilike.${pattern}`,
    );
  }

  const { data, error, count } = await query;
  if (params.page > 1 && (error?.code === "PGRST103" || data?.length === 0)) {
    return listAuditLogs({ ...params, page: 1 });
  }
  if (error) throw new Error("Could not load audit logs.", { cause: error });

  const total = count ?? 0;
  return {
    rows: data.map((row) => ({
      ...row,
      old_data: sanitizeAuditSnapshot(row.old_data),
      new_data: sanitizeAuditSnapshot(row.new_data),
    })),
    total,
    page: params.page,
    pageCount: Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE)),
  };
}

/** Records an explicit admin action (e.g. CSV export) through the DB helper. */
export async function recordAdminAudit(input: {
  action: string;
  tableName?: string;
  recordId?: string;
  oldData?: Json;
  newData?: Json;
}): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("record_admin_audit", {
    p_action: input.action,
    p_table_name: input.tableName,
    p_record_id: input.recordId,
    p_old_data: input.oldData,
    p_new_data: input.newData,
  });
  if (error) {
    console.error("[audit] recordAdminAudit failed", error.message);
  }
}

