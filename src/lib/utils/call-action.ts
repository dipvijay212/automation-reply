import type { ActionResult } from "@/types/action";

export const NETWORK_ERROR_MESSAGE = "Network error. Check your internet connection and try again.";

function isNextControlFlow(error: unknown): boolean {
  const digest = (error as { digest?: unknown } | null)?.digest;
  return typeof digest === "string" && digest.startsWith("NEXT_");
}

/**
 * Calls a Server Action from the client. A thrown error (the request never
 * reached the server, or the server crashed) becomes a failed ActionResult
 * instead of an unhandled rejection. Next.js control flow (redirect,
 * notFound) is re-thrown so navigation still happens.
 */
export async function callAction<T>(
  action: () => Promise<ActionResult<T>>,
): Promise<ActionResult<T>> {
  try {
    return await action();
  } catch (error) {
    if (isNextControlFlow(error)) throw error;
    return {
      ok: false,
      error:
        typeof navigator !== "undefined" && navigator.onLine === false
          ? "You appear to be offline. Reconnect and try again."
          : NETWORK_ERROR_MESSAGE,
    };
  }
}
