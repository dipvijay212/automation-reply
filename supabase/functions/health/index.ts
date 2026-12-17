// Health check Edge Function. Also serves as the template for scheduled jobs:
// Supabase Cron calls it with the `x-cron-secret` header.
//
// Deploy:  supabase functions deploy health --no-verify-jwt
import { corsHeaders } from "../_shared/cors.ts";
import { isAuthorizedCronRequest, json } from "../_shared/http.ts";

Deno.serve((request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  if (!isAuthorizedCronRequest(request)) return json({ ok: false, error: "Unauthorized" }, 401);

  return json({ ok: true, data: { status: "ok", time: new Date().toISOString() } });
});
