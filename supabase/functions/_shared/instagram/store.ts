import { createClient } from "npm:@supabase/supabase-js@2";

import type { Store } from "./types.ts";

type ClaimedEvent = {
  id: string;
  attempts: number;
  instagram_account_id: string | null;
  ig_entry_id: string | null;
  occurred_at: string | null;
  received_at: string;
  payload: {
    value?: {
      id?: string;
      text?: string | null;
      from?: { id?: string | null; username?: string | null };
      media?: { id?: string | null; original_media_id?: string | null };
    };
  } | null;
};

/** Database access with the service role, which bypasses RLS. */
export function createStore(url: string, secretKey: string): Store {
  const db = createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  /** Throws database errors without the values that were sent. */
  function check<T>(step: string, result: { data: T; error: { message: string } | null }): T {
    if (result.error) throw new Error(`Database: ${step}: ${result.error.message}`);
    return result.data;
  }

  return {
    async getAdminId(jwt) {
      const { data, error } = await db.auth.getUser(jwt);
      if (error || !data.user) return null;
      const profile = check(
        "load profile",
        await db.from("profiles").select("role").eq("id", data.user.id).maybeSingle(),
      );
      return profile?.role === "admin" ? data.user.id : null;
    },
    async createState(hash, userId) {
      check(
        "save state",
        await db.rpc("create_instagram_oauth_state", { p_state_hash: hash, p_user_id: userId }),
      );
    },
    async consumeState(hash) {
      const row = check(
        "use state",
        await db.rpc("consume_instagram_oauth_state", { p_state_hash: hash }),
      )?.[0];
      return row ? { expectedIgUserId: row.expected_ig_user_id } : null;
    },
    async saveConnection(input) {
      check(
        "save connection",
        await db.rpc("save_instagram_connection", {
          p_ig_user_id: input.igUserId,
          p_username: input.username,
          p_display_name: input.name,
          p_profile_picture_url: input.pictureUrl,
          p_account_type: input.accountType,
          p_permissions: input.permissions,
          p_access_token: input.accessToken,
          p_expires_at: input.expiresAt,
        }),
      );
    },
    async saveToken(connectionId, accessToken, expiresAt) {
      return (
        check(
          "save token",
          await db.rpc("save_instagram_token", {
            p_connection_id: connectionId,
            p_access_token: accessToken,
            p_expires_at: expiresAt,
          }),
        ) === true
      );
    },
    async recordHealth(connectionId, { health, error, account }) {
      check(
        "record health",
        await db.rpc("record_instagram_health", {
          p_connection_id: connectionId,
          p_health: health,
          p_error: error,
          p_username: account?.username ?? null,
          p_display_name: account?.name ?? null,
          p_profile_picture_url: account?.pictureUrl ?? null,
          p_account_type: account?.accountType ?? null,
        }),
      );
    },
    async recordPermissionError(connectionId, error) {
      check(
        "record permission error",
        await db.rpc("record_instagram_permission_error", {
          p_connection_id: connectionId,
          p_error: error,
        }),
      );
    },
    async disconnect() {
      return check("disconnect", await db.rpc("disconnect_instagram")) === true;
    },
    async getConnection() {
      const row = check("load connection", await db.rpc("get_instagram_connection"))?.[0];
      if (!row) return null;
      return {
        accountId: row.account_id,
        connectionId: row.connection_id,
        igUserId: row.ig_user_id,
        username: row.username,
        accessToken: row.access_token,
        permissions: row.permissions,
        expiresAt: row.expires_at,
        refreshedAt: row.refreshed_at,
        health: row.health,
      };
    },
    async saveSubscription(accountId, fields, at) {
      check(
        "save subscription",
        await db
          .from("instagram_accounts")
          .update({ webhook_fields: fields, webhook_subscribed_at: at })
          .eq("id", accountId)
          .eq("is_active", true),
      );
    },
    async beginMediaSync(accountId, userId) {
      const row = check(
        "start media sync",
        await db.rpc("begin_instagram_media_sync", {
          p_account_id: accountId,
          p_user_id: userId,
        }),
      )?.[0];
      return { runId: row.run_id, blocked: row.blocked, retryAt: row.retry_at };
    },
    async saveMedia(accountId, runId, items, hasCaptions) {
      return (
        check(
          "save media",
          await db.rpc("save_instagram_media", {
            p_account_id: accountId,
            p_run_id: runId,
            p_items: items,
            p_has_captions: hasCaptions,
          }),
        ) === true
      );
    },
    async finishMediaSync(runId, result) {
      check(
        "finish media sync",
        await db.rpc("finish_instagram_media_sync", {
          p_run_id: runId,
          p_status: result.status,
          p_error: result.error,
          p_retry_at: result.retryAt,
          p_captions_available: result.captionsAvailable,
          p_mark_missing: result.markMissing,
          p_covers_from: result.coversFrom,
        }),
      );
    },
    async getWebhookAccount() {
      const row = check(
        "load account",
        await db
          .from("instagram_accounts")
          .select("id, ig_user_id, username")
          .eq("is_active", true)
          .order("connected_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
      );
      return row ? { accountId: row.id, igUserId: row.ig_user_id, username: row.username } : null;
    },
    async acceptEvents(events) {
      check("store events", await db.rpc("accept_webhook_events", { p_events: events }));
    },
    async listPollMedia(accountId) {
      const rows = check(
        "list media to poll",
        await db.rpc("list_comment_poll_media", { p_account_id: accountId }),
      );
      return ((rows ?? []) as { ig_media_id: string }[]).map((row) => row.ig_media_id);
    },
    async knownEventKeys(keys) {
      if (keys.length === 0) return [];
      const rows = check(
        "find stored events",
        await db.from("webhook_events").select("dedupe_key").in("dedupe_key", keys),
      );
      return (rows ?? []).map((row: { dedupe_key: string }) => row.dedupe_key);
    },
    async claimComments() {
      const rows = check("claim comments", await db.rpc("claim_webhook_events", { p_limit: 10 }));
      return (rows ?? []).map((row: ClaimedEvent) => {
        const value = row.payload?.value;
        // A delayed delivery must not extend the 7 days: take the earlier time.
        const received = Date.parse(row.received_at);
        const occurred = row.occurred_at ? Date.parse(row.occurred_at) : received;
        return {
          eventId: row.id,
          attempt: row.attempts,
          accountId: row.instagram_account_id,
          igEntryId: row.ig_entry_id,
          commentId: value?.id ?? null,
          text: value?.text ?? null,
          fromId: value?.from?.id ?? null,
          fromUsername: value?.from?.username ?? null,
          mediaIds: [value?.media?.id, value?.media?.original_media_id].filter(
            (id): id is string => typeof id === "string",
          ),
          commentedAt: new Date(Math.min(received, occurred)).toISOString(),
        };
      });
    },
    async loadCommentContext(comment) {
      return check(
        "load automation",
        await db.rpc("load_comment_context", {
          p_account_id: comment.accountId,
          p_media_ids: comment.mediaIds,
          p_comment_id: comment.commentId,
        }),
      );
    },
    async queuePrivateReply(comment, reply) {
      return check(
        "queue reply",
        await db.rpc("queue_private_reply", {
          p_event_id: comment.eventId,
          p_attempt: comment.attempt,
          p_automation_id: reply.automationId,
          p_message_text: reply.privateText,
          p_public_reply_text: reply.publicText,
          p_expires_at: reply.deadline,
        }),
      );
    },
    async ignoreComment(comment, code, reason) {
      return (
        check(
          "ignore comment",
          await db.rpc("ignore_webhook_event", {
            p_id: comment.eventId,
            p_attempt: comment.attempt,
            p_reason_code: code,
            p_reason: reason,
          }),
        ) === true
      );
    },
    async retryComment(comment, error, retryAt) {
      check(
        "retry comment",
        await db.rpc("finish_webhook_event", {
          p_id: comment.eventId,
          p_attempt: comment.attempt,
          p_status: "failed",
          p_error: error,
          p_retry_at: retryAt,
        }),
      );
    },
    async claimMessage() {
      const row = check("claim message", await db.rpc("claim_message_jobs", { p_limit: 1 }))?.[0];
      if (!row) return null;
      return {
        id: row.id,
        attempt: row.attempts,
        accountId: row.instagram_account_id,
        eventId: row.webhook_event_id,
        type: row.message_type,
        commentId: row.comment_id,
        text: row.payload.text,
      };
    },
    async beginSend(message) {
      return (
        check(
          "begin sending",
          await db.rpc("begin_message_send", { p_id: message.id, p_attempt: message.attempt }),
        ) === true
      );
    },
    async finishMessage(message, result) {
      const sent = result.status === "accepted";
      return check(
        "record message",
        await db.rpc("finish_message", {
          p_id: message.id,
          p_attempt: message.attempt,
          p_status: result.status,
          p_reason_code: sent ? "reply_sent" : result.code,
          p_error: sent ? null : result.error,
          p_retry_at: result.status === "failed" ? result.retryAt : null,
          p_message_id: sent ? result.messageId : null,
          p_recipient_id: sent ? result.recipientId : null,
          p_details: result.details,
          p_pause_until: result.pauseUntil,
        }),
      );
    },
    async recordCall(name, caller, failed) {
      check(
        "count call",
        await db.rpc("record_function_call", {
          p_function: name,
          p_caller: caller,
          p_failed: failed,
        }),
      );
    },
    async getCommentEvent(id) {
      const row = check(
        "load event",
        await db
          .from("webhook_events")
          .select("id, instagram_account_id, field, signature_valid, status, last_error, payload")
          .eq("id", id)
          .maybeSingle(),
      );
      if (!row) return null;
      return {
        id: row.id,
        accountId: row.instagram_account_id,
        field: row.field,
        signatureValid: row.signature_valid,
        status: row.status,
        lastError: row.last_error,
        commentId: row.payload?.value?.id ?? null,
      };
    },
    async claimReply(eventId, userId, text) {
      return check(
        "claim reply",
        await db.rpc("claim_instagram_test_reply", {
          p_event_id: eventId,
          p_user_id: userId,
          p_message_text: text,
        }),
      );
    },
    async finishReply(replyId, result) {
      check(
        "record reply",
        await db.rpc("finish_instagram_test_reply", {
          p_reply_id: replyId,
          p_status: result.status,
          ...(result.status === "sent"
            ? { p_recipient_id: result.recipientId, p_message_id: result.messageId }
            : { p_error: result.error }),
        }),
      );
    },
  };
}
