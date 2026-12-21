import { watched } from "./health.ts";
import { AppError, adminPost, randomToken, requireConnection, sha256 } from "./http.ts";
import { REQUIRED_PERMISSIONS } from "./meta.ts";
import { firstMediaPage } from "./sync-media.ts";
import type { Deps } from "./types.ts";

/** Every extra field means more customer data. Docs: docs/instagram-webhook.md */
const WEBHOOK_FIELDS = ["comments", "messages"];

/**
 * POST {action}, admin only:
 *   connect_system_user  validate server-side System User token + IG account and store in Vault
 *   authorize            start Unified Login OAuth dialog (when META_CONFIGURATION_ID is used)
 *   reel                 fetch the newest reel that can take comments
 *   subscribe            subscribe the account to comment and message webhooks
 */
export function handleConnect(request: Request, deps: Deps): Promise<Response> {
  return adminPost(request, deps, async ({ action }, userId) => {
    const { store, meta, config } = deps;

    if (action === "connect_system_user") {
      const { igAccountId, accessToken } = config.systemUser;
      if (!igAccountId || !accessToken) {
        throw new AppError(
          400,
          "Server-side System User secrets are missing (set INSTAGRAM_ACCOUNT_ID and INSTAGRAM_ACCESS_TOKEN)",
        );
      }
      if (!/^\d{1,32}$/.test(igAccountId)) {
        throw new AppError(400, "INSTAGRAM_ACCOUNT_ID must be a numeric Instagram account ID");
      }

      const existing = await store.getConnection();
      if (existing && existing.igUserId !== igAccountId) {
        throw new AppError(
          409,
          "Disconnect the current Instagram account before connecting a different account",
        );
      }

      const debug = await meta.debugToken(accessToken);
      if (!debug.isValid) {
        throw new AppError(400, "The configured System User access token is invalid or revoked");
      }
      if (debug.expiresAt && new Date(debug.expiresAt) <= deps.now()) {
        throw new AppError(400, "The configured System User access token has expired");
      }

      const account = await meta.getAccount(igAccountId, accessToken);
      if (account.igUserId !== igAccountId) {
        throw new AppError(400, "Meta returned a different Instagram account ID than configured");
      }

      await store.saveConnection({
        ...account,
        permissions: debug.scopes,
        accessToken,
        expiresAt: debug.expiresAt,
      });

      const missingPermissions = REQUIRED_PERMISSIONS.filter((p) => !debug.scopes.includes(p));
      return {
        connected: true,
        igUserId: account.igUserId,
        username: account.username,
        permissions: debug.scopes,
        missingPermissions,
        systemUser: debug.expiresAt === null,
      };
    }

    if (action === "authorize") {
      const state = randomToken();
      await store.createState(await sha256(state), userId);
      return { url: meta.authorizeUrl(config.redirectUri, state) };
    }
    if (action !== "reel" && action !== "subscribe") throw new AppError(400, "Unknown action");

    const connection = await requireConnection(deps);
    const { accountId, igUserId, accessToken } = connection;
    return watched(deps, connection, async () => {
      if (action === "reel") {
        const { page, allFields } = await firstMediaPage(deps, connection, 50);
        const reel = page.items.find(
          (m) => m.media_product_type === "REELS" && m.is_comment_enabled !== false,
        );
        if (!reel) {
          throw new AppError(
            404,
            `No published reel with comments on among the newest ${page.items.length} posts. Publish one, then try again`,
          );
        }
        await store.saveMedia(accountId, null, [reel], allFields);
        return { permalink: reel.permalink };
      }

      await meta.subscribe(igUserId, WEBHOOK_FIELDS, accessToken);
      await store.saveSubscription(accountId, WEBHOOK_FIELDS, deps.now().toISOString());
      await store.recordPermissionError(connection.connectionId, null);
      return { fields: WEBHOOK_FIELDS };
    });
  });
}
