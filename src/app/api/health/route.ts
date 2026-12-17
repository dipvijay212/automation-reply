import { connection } from "next/server";

import { jsonOk } from "@/lib/api/response";

/** Liveness probe for uptime monitors. Exposes no configuration. */
export async function GET() {
  // Opt out of prerendering so the probe reflects the running server.
  await connection();
  return jsonOk({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
}
