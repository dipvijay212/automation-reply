import { sha256 } from "./http.ts";
import { MetaApiError, REQUIRED_PERMISSIONS } from "./meta.ts";
import type { Deps } from "./types.ts";

/**
 * GET, opened by Meta Unified Login after OAuth authorization. The state proves
 * that the admin started it. Always ends on /admin/instagram with a fixed code;
 * tokens and Meta's error messages never enter the redirect URL.
 */
export async function handleCallback(request: Request, deps: Deps): Promise<Response> {
  const back = (result: string, code?: number) => {
    const url = new URL("/admin/instagram", deps.config.siteUrl);
    url.searchParams.set("result", result);
    if (code !== undefined) url.searchParams.set("code", String(code));
    return new Response(null, {
      status: 303,
      headers: {
        Location: url.href,
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
    });
  };

  try {
    if (request.method !== "GET") return new Response(null, { status: 405 });
    const params = new URL(request.url).searchParams;
    const state = params.get("state") ?? "";
    const login = /^[0-9a-f]{64}$/.test(state)
      ? await deps.store.consumeState(await sha256(state))
      : null;
    if (!login) return back("invalid_state");
    if (params.get("error")) return back("denied");
    const code = params.get("code")?.replace(/#_$/, "");
    if (!code || code.length > 2048) return back("error");

    const exchanged = await deps.meta.exchangeCode(code, deps.config.redirectUri);
    const debug = await deps.meta.debugToken(exchanged.accessToken);
    if (!debug.isValid) return back("error");

    const targetIgId =
      login.expectedIgUserId ?? deps.config.systemUser.igAccountId ?? debug.targetIds[0] ?? null;
    if (!targetIgId) return back("error");

    const account = await deps.meta.getAccount(targetIgId, exchanged.accessToken);
    // Reconnecting must not silently switch accounts: disconnect first.
    if (login.expectedIgUserId && login.expectedIgUserId !== account.igUserId) {
      return back("wrong_account");
    }

    const expiresAt = debug.expiresAt
      ? debug.expiresAt
      : exchanged.expiresInSeconds
        ? new Date(deps.now().getTime() + exchanged.expiresInSeconds * 1000).toISOString()
        : null;

    await deps.store.saveConnection({
      ...account,
      permissions: debug.scopes,
      accessToken: exchanged.accessToken,
      expiresAt,
    });
    const complete = REQUIRED_PERMISSIONS.every((p) => debug.scopes.includes(p));
    return back(complete ? "connected" : "missing_permissions");
  } catch (error) {
    if (error instanceof MetaApiError) {
      console.error("[instagram-callback] Meta error", JSON.stringify(error.details));
      return back("meta_error", error.details.code);
    }
    console.error("[instagram-callback]", error instanceof Error ? error.message : "unknown");
    return back("error");
  }
}
