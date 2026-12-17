import { watched } from "./health.ts";
import { AppError, adminPost, randomToken, requireConnection, sha256 } from "./http.ts";
import { firstMediaPage } from "./sync-media.ts";
import type { Deps } from "./types.ts";

/** Every extra field means more customer data. Docs: docs/instagram-webhook.md */
const WEBHOOK_FIELDS = ["comments", "messages"];

/**
 * POST {action}, admin only:
 *   authorize  start the login; returns Instagram's authorization URL
 *   reel       fetch the newest reel that can take comments
 *   subscribe  subscribe the account to comment and message webhooks
 */
export function handleConnect(request: Request, deps: Deps): Promise<Response> {
  return adminPost(request, deps, async ({ action }, userId) => {
    const { store, meta, config } = deps;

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
