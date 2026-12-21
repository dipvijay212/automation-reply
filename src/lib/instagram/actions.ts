"use server";

import { z } from "zod";

import { requireAdmin } from "@/lib/auth/dal";
import { callInstagramFunction, type InstagramFunction } from "@/services/instagram.service";
import type { ActionResult } from "@/types/action";

/**
 * Validates and imports the server-side Meta Unified Login System User token
 * and Instagram account ID into Supabase Vault. Tokens never reach the browser.
 */
export async function connectSystemUserAction(): Promise<ActionResult<{ username?: string }>> {
  await requireAdmin();
  const result = await callInstagramFunction<{ username?: string }>("instagram-connect", {
    action: "connect_system_user",
  });
  return result.ok
    ? {
        ok: true,
        data: result.data,
        message: result.data?.username
          ? `Connected @${result.data.username} via Meta Unified Login.`
          : "Instagram account connected.",
      }
    : result;
}

/** Optional Unified Login OAuth dialog URL when META_CONFIGURATION_ID is used. */
export async function startInstagramLoginAction(): Promise<ActionResult<{ url: string }>> {
  await requireAdmin();
  const result = await callInstagramFunction<{ url: string }>("instagram-connect", {
    action: "authorize",
  });
  if (result.ok && !isMetaLoginUrl(result.data.url)) {
    return { ok: false, error: "The login address isn't Meta's official OAuth endpoint." };
  }
  return result;
}

/** Accept only Meta's Facebook Login for Business OAuth dialog endpoint. */
function isMetaLoginUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    url.origin === "https://www.facebook.com" && /^(\/v\d+\.\d+)?\/dialog\/oauth$/.test(url.pathname)
  );
}

const STEPS = {
  reel: { fn: "instagram-connect", message: "Reel found." },
  subscribe: { fn: "instagram-connect", message: "Subscribed to comments and messages." },
  refresh: { fn: "refresh-instagram-token", message: "Token verified against Meta." },
  disconnect: { fn: "instagram-disconnect", message: "Instagram disconnected." },
} as const satisfies Record<string, { fn: InstagramFunction; message: string }>;
export type InstagramStep = keyof typeof STEPS;

export async function runInstagramStepAction(step: InstagramStep): Promise<ActionResult> {
  await requireAdmin();
  if (!Object.hasOwn(STEPS, step)) return { ok: false, error: "Unknown step." };
  const { fn, message } = STEPS[step];
  const result = await callInstagramFunction(fn, { action: step });
  return result.ok ? { ok: true, data: undefined, message } : result;
}

/** Succeeds only when Meta confirmed the token and account. */
export async function checkInstagramAction(): Promise<ActionResult> {
  await requireAdmin();
  const result = await callInstagramFunction<{ health: string; error: string | null }>(
    "instagram-account-status",
    {},
  );
  if (!result.ok) return result;
  return result.data.health === "ok"
    ? { ok: true, data: undefined, message: "Meta confirmed the token and account." }
    : { ok: false, error: result.data.error ?? "Meta didn't confirm the account." };
}

export async function sendTestReplyAction(eventId: string): Promise<ActionResult> {
  await requireAdmin();
  if (!z.uuid().safeParse(eventId).success) return { ok: false, error: "Choose a comment." };
  const result = await callInstagramFunction("instagram-test-reply", { eventId });
  return result.ok
    ? { ok: true, data: undefined, message: "Meta accepted the private reply." }
    : result;
}
