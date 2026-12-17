import { corsHeaders } from "./cors.ts";

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

/** Constant-time string comparison. */
function safeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const x = encoder.encode(a);
  const y = encoder.encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

/**
 * Verifies the `x-cron-secret` header sent by Supabase Cron jobs.
 * Set the secret with:  supabase secrets set CRON_SECRET=...
 */
export function isAuthorizedCronRequest(request: Request): boolean {
  const expected = Deno.env.get("CRON_SECRET");
  const received = request.headers.get("x-cron-secret");
  return Boolean(expected && received && safeEqual(received, expected));
}
