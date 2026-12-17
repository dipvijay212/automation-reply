import type { NextRequest } from "next/server";

import { recordShopEvent } from "@/services/shop-events.service";

/** Characters. A valid event is well below this. */
const MAX_BODY = 200;
const BOTS = /bot|crawl|spider|slurp|preview|headless|lighthouse/i;

/**
 * Counts a view or click on the public page (see components/shop/click-counter).
 * Nothing about the visitor is stored or logged: no IP address, browser,
 * referrer, cookie or ID. Always answers 204, as nobody waits for the answer.
 */
export async function POST(request: NextRequest) {
  const done = new Response(null, { status: 204 });
  if (!isSameOrigin(request) || BOTS.test(request.headers.get("user-agent") ?? "bot")) return done;
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return done;

  try {
    const body = await request.text();
    if (body.length <= MAX_BODY) await recordShopEvent(JSON.parse(body));
  } catch (error) {
    if (!(error instanceof SyntaxError)) console.error("[shop-events]", (error as Error).message);
  }
  return done;
}

/** Browsers add these headers themselves, so other websites can't count here. */
function isSameOrigin(request: NextRequest): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const origin = request.headers.get("origin");
  return origin !== null && URL.parse(origin)?.host === request.headers.get("host");
}
