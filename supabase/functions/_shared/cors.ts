// Shared CORS headers for Edge Functions invoked from a browser.
// Server-to-server callers (Supabase Cron, webhooks) do not need them.
export const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
