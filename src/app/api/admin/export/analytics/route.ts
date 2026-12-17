import { connection, type NextRequest } from "next/server";

import { parseDateRange } from "@/lib/analytics/date-range";
import { getAuthStatus } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { buildCsv } from "@/lib/utils/csv";
import { getAnalyticsReport } from "@/services/analytics.service";
import { recordAdminAudit } from "@/services/audit-logs.service";

/**
 * Admin-only CSV export of aggregate analytics series and product totals for a
 * date range. Never includes customer identifiers, usernames, or comment text.
 */
export async function GET(request: NextRequest) {
  await connection();
  const auth = await getAuthStatus();
  if (auth.kind === "anonymous") {
    return new Response("Unauthorized", { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  if (auth.kind === "forbidden") {
    return new Response("Forbidden", { status: 403, headers: { "Cache-Control": "no-store" } });
  }

  const query = Object.fromEntries(request.nextUrl.searchParams.entries());
  const range = parseDateRange(query);

  try {
    const supabase = await createClient();
    const [report, topProductsRes] = await Promise.all([
      getAnalyticsReport(range),
      supabase.rpc("analytics_top_products", {
        p_from: range.from,
        p_to: range.to,
        p_sort: query.sort === "clicks" ? "clicks" : "replies",
        p_limit: 100,
        p_offset: 0,
      }),
    ]);

    if (topProductsRes.error) {
      return new Response("Failed to export analytics", {
        status: 500,
        headers: { "Cache-Control": "no-store" },
      });
    }

    const csv = buildCsv(
      [
        "section",
        "period_or_code",
        "label_or_name",
        "comments_received",
        "comments_matched",
        "replies_accepted",
        "replies_failed",
        "replies_uncertain",
        "product_views",
        "product_page_clicks",
        "total_clicks",
      ],
      [
        ...report.points.map((pt) => [
          "time_series",
          pt.bucket,
          pt.label,
          pt.commentsReceived ?? 0,
          pt.commentsMatched ?? 0,
          pt.repliesAccepted ?? 0,
          pt.repliesFailed ?? 0,
          pt.repliesUncertain ?? 0,
          pt.productViews ?? 0,
          pt.productPageClicks ?? 0,
          pt.clicks ?? 0,
        ]),
        ...topProductsRes.data.map((p) => [
          "product_summary",
          p.product_code,
          p.name,
          "",
          "",
          p.replies_accepted,
          p.replies_failed,
          "",
          p.product_views,
          p.product_page_clicks,
          p.clicks,
        ]),
      ],
    );

    await recordAdminAudit({
      action: "export_csv",
      tableName: "analytics_counts",
      newData: {
        from: range.from,
        to: range.to,
        series_rows: report.points.length,
        product_rows: topProductsRes.data.length,
      },
    });

    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="dealkhoj-analytics-${range.from}-to-${range.to}.csv"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response("Failed to export analytics", {
      status: 500,
      headers: { "Cache-Control": "no-store" },
    });
  }
}

