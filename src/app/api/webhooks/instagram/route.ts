import { type NextRequest } from "next/server";

import { jsonError, jsonOk } from "@/lib/api/response";
import { getServerEnv } from "@/lib/env/server";
import { resolveVerificationChallenge, verifyMetaSignature } from "@/lib/meta/webhook";
import type { InstagramWebhookPayload } from "@/types/instagram";

/**
 * Instagram webhook endpoint (configure in the Meta App Dashboard).
 *
 * Foundation only: the verification handshake and signature check are
 * implemented; event processing is added with the automations module.
 */
export function GET(request: NextRequest) {
  const { META_WEBHOOK_VERIFY_TOKEN } = getServerEnv();
  if (!META_WEBHOOK_VERIFY_TOKEN) return jsonError("Webhook not configured", 503);

  const challenge = resolveVerificationChallenge(
    request.nextUrl.searchParams,
    META_WEBHOOK_VERIFY_TOKEN,
  );
  if (!challenge) return jsonError("Verification failed", 403);

  return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
}

export async function POST(request: NextRequest) {
  const { META_APP_SECRET } = getServerEnv();
  if (!META_APP_SECRET) return jsonError("Webhook not configured", 503);

  const rawBody = await request.text();
  const signature = request.headers.get("x-hub-signature-256");
  if (!verifyMetaSignature(rawBody, signature, META_APP_SECRET)) {
    return jsonError("Invalid signature", 401);
  }

  let payload: InstagramWebhookPayload;
  try {
    payload = JSON.parse(rawBody) as InstagramWebhookPayload;
  } catch {
    return jsonError("Invalid JSON", 400);
  }

  // TODO(automations module): persist and process `payload.entry` events.
  // Respond quickly; Meta retries deliveries that do not return 200.
  return jsonOk({ received: payload.entry?.length ?? 0 });
}
