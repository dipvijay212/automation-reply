import { sha256 } from "./http.ts";
import { MetaApiError, REQUIRED_PERMISSIONS } from "./meta.ts";
import type { Deps } from "./types.ts";

/**
 * GET, opened by Instagram after the login. The state proves that the admin
 * started it. Always ends on the settings page with a fixed result code; Meta's
 * error text goes to the function logs, never into the URL.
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

    const short = await deps.meta.exchangeCode(code, deps.config.redirectUri);
    const long = await deps.meta.exchangeForLongLived(short.accessToken);
    const account = await deps.meta.getAccount(long.accessToken);
    const { accountType } = account;
    if (accountType !== "BUSINESS" && accountType !== "MEDIA_CREATOR") {
      return back("not_professional");
    }
    // Reconnecting must not silently switch accounts: disconnect first.
    if (login.expectedIgUserId && login.expectedIgUserId !== account.igUserId) {
      return back("wrong_account");
    }

    await deps.store.saveConnection({
      ...account,
      accountType,
      permissions: short.permissions,
      accessToken: long.accessToken,
      expiresAt: new Date(deps.now().getTime() + long.expiresInSeconds * 1000).toISOString(),
    });
    const complete = REQUIRED_PERMISSIONS.every((p) => short.permissions.includes(p));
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
