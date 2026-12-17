import { timingSafeEqual } from "node:crypto";

import { connection, type NextRequest } from "next/server";

import { jsonError, jsonOk } from "@/lib/api/response";
import { getServerEnv } from "@/lib/env/server";
import { cleanupOrphanedProductImages } from "@/services/product-images.service";

/**
 * Removes files and rows left by failed or abandoned product image uploads
 * (older than 24 h). Call on a schedule, e.g. hourly or daily, with
 * `Authorization: Bearer $CRON_SECRET`. GET is accepted for Vercel Cron,
 * POST for Supabase Cron (pg_net) or any other scheduler.
 */
async function handle(request: NextRequest) {
  await connection();
  const secret = getServerEnv().CRON_SECRET;
  if (!secret) return jsonError("CRON_SECRET is not configured.", 503);

  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return jsonError("Unauthorized", 401);
  }

  try {
    const result = await cleanupOrphanedProductImages();
    return jsonOk(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[product-images] cleanup failed", error);
    return jsonError("Cleanup failed. Check the server logs.", 500);
  }
}

export const GET = handle;
export const POST = handle;
