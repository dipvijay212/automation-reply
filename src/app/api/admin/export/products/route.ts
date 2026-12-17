import { connection } from "next/server";

import { getAuthStatus } from "@/lib/auth/dal";
import { todayIst } from "@/lib/products/price-verification";
import { createClient } from "@/lib/supabase/server";
import { buildCsv } from "@/lib/utils/csv";
import { recordAdminAudit } from "@/services/audit-logs.service";

/**
 * Admin-only CSV export of authorized product catalog data (no customer PII or
 * internal secrets).
 */
export async function GET() {
  await connection();
  const auth = await getAuthStatus();
  if (auth.kind === "anonymous") {
    return new Response("Unauthorized", { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  if (auth.kind === "forbidden") {
    return new Response("Forbidden", { status: 403, headers: { "Cache-Control": "no-store" } });
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("search_products", {
    p_status: "all",
    p_sort: "code_asc",
    p_limit: 5000,
    p_offset: 0,
  });
  if (error) {
    return new Response("Failed to export products", {
      status: 500,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const csv = buildCsv(
    [
      "product_code",
      "name",
      "slug",
      "category",
      "display_price",
      "original_price",
      "currency",
      "price_last_verified_at",
      "is_active",
      "is_published",
      "is_featured",
      "is_public",
      "archived_at",
      "retailers",
      "active_automations",
      "created_at",
      "updated_at",
    ],
    data.map((row) => [
      row.product_code,
      row.name,
      row.slug,
      row.category,
      row.display_price,
      row.original_price,
      row.currency,
      row.price_last_verified_at,
      row.is_active,
      row.is_published,
      row.is_featured,
      row.is_public,
      row.archived_at,
      row.retailers.join("; "),
      row.active_automations,
      row.created_at,
      row.updated_at,
    ]),
  );

  await recordAdminAudit({
    action: "export_csv",
    tableName: "products",
    newData: { row_count: data.length },
  });

  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="dealkhoj-products-${todayIst()}.csv"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

