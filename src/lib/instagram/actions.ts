"use server";

import { z } from "zod";

import { requireAdmin } from "@/lib/auth/dal";
import { callInstagramFunction, type InstagramFunction } from "@/services/instagram.service";
import type { ActionResult } from "@/types/action";

/** Returns Instagram's login page for the browser to open. */
export async function startInstagramLoginAction(): Promise<ActionResult<{ url: string }>> {
  await requireAdmin();
  const result = await callInstagramFunction<{ url: string }>("instagram-connect", {
    action: "authorize",
  });
  if (result.ok && !isInstagramLogin(result.data.url)) {
    return { ok: false, error: "The login address isn't Instagram's." };
  }
  return result;
}

/** The browser is sent to this address, so accept nothing else. */
function isInstagramLogin(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.origin === "https://www.instagram.com" && url.pathname === "/oauth/authorize";
}

const STEPS = {
  reel: { fn: "instagram-connect", message: "Reel found." },
  subscribe: { fn: "instagram-connect", message: "Subscribed to comments." },
  refresh: { fn: "refresh-instagram-token", message: "Token extended." },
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

/** Succeeds only when Meta confirmed the account. */
export async function checkInstagramAction(): Promise<ActionResult> {
  await requireAdmin();
  const result = await callInstagramFunction<{ health: string; error: string | null }>(
    "instagram-account-status",
    {},
  );
  if (!result.ok) return result;
  return result.data.health === "ok"
    ? { ok: true, data: undefined, message: "Meta confirmed the account." }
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
