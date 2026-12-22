import type { CommentContext, Decision, QueuedComment } from "../automation/decide.ts";
import type { MediaItem, MetaClient, MetaErrorDetails } from "./meta.ts";

export type Connection = {
  accountId: string;
  /** Changes with every login. Writes for an older connection are dropped. */
  connectionId: string;
  igUserId: string;
  username: string;
  accessToken: string;
  permissions: string[];
  expiresAt: string | null;
  refreshedAt: string | null;
  health: string;
};

export type AccountProfile = {
  igUserId: string;
  username: string;
  name: string | null;
  pictureUrl: string | null;
  accountType: string | null;
};

export type CommentEvent = {
  id: string;
  accountId: string | null;
  field: string | null;
  signatureValid: boolean;
  status: string;
  lastError: string | null;
  commentId: string | null;
};

/** Database access, implemented with the service role in store.ts. */
export type Store = {
  /** The user's ID when the JWT is valid and the user is an admin. */
  getAdminId(jwt: string): Promise<string | null>;
  createState(hash: string, userId: string): Promise<void>;
  /** Null when the state is unknown, used, expired or not from an admin. */
  consumeState(hash: string): Promise<{ expectedIgUserId: string | null } | null>;
  saveConnection(input: {
    igUserId: string;
    username: string;
    name: string | null;
    pictureUrl: string | null;
    accountType: string | null;
    permissions: string[];
    accessToken: string;
    expiresAt: string | null;
  }): Promise<void>;
  /** False when the connection was replaced or removed meanwhile. */
  saveToken(connectionId: string, accessToken: string, expiresAt: string): Promise<boolean>;
  recordHealth(
    connectionId: string,
    result: { health: string; error: string | null; account?: AccountProfile },
  ): Promise<void>;
  recordPermissionError(connectionId: string, error: string | null): Promise<void>;
  /** False when nothing was connected. */
  disconnect(): Promise<boolean>;
  getConnection(): Promise<Connection | null>;
  saveSubscription(accountId: string, fields: string[], at: string): Promise<void>;
  beginMediaSync(
    accountId: string,
    userId: string,
  ): Promise<{ runId: string | null; blocked: string | null; retryAt: string | null }>;
  /** False when the run was replaced or the account was disconnected. */
  saveMedia(
    accountId: string,
    runId: string | null,
    items: MediaItem[],
    hasCaptions: boolean,
  ): Promise<boolean>;
  finishMediaSync(runId: string, result: MediaSyncResult): Promise<void>;
  /** The connected account, without its token. */
  getWebhookAccount(): Promise<WebhookAccount | null>;
  /** Stores and queues all events in one transaction; repeats are only counted. */
  acceptEvents(events: AcceptedEvent[]): Promise<void>;
  /** Media IDs whose comments the poller reads: posts with automations, then the newest. */
  listPollMedia(accountId: string): Promise<string[]>;
  /** The given dedupe keys that are already stored. */
  knownEventKeys(keys: string[]): Promise<string[]>;
  /** Comments waiting to be handled, each given to one worker. */
  claimComments(): Promise<QueuedComment[]>;
  loadCommentContext(comment: QueuedComment): Promise<CommentContext>;
  /** Closes the event with it. "lost": another worker took over, or it was cancelled. */
  queuePrivateReply(
    comment: QueuedComment,
    reply: Extract<Decision, { action: "reply" }>,
  ): Promise<"queued" | "duplicate" | "lost">;
  /** False when this claim is no longer valid. */
  ignoreComment(comment: QueuedComment, code: string, reason: string): Promise<boolean>;
  retryComment(comment: QueuedComment, error: string, retryAt: string): Promise<void>;
  /** The next message due, or null: none is due, or sending is paused. */
  claimMessage(): Promise<QueuedMessage | null>;
  /** Right before the call to Meta. False when it may no longer be sent. */
  beginSend(message: QueuedMessage): Promise<boolean>;
  /** The new status ("pending" = another try later), or null when the lease was lost. */
  finishMessage(message: QueuedMessage, result: SendResult): Promise<string | null>;
  /** Counts a call of an Edge Function. */
  recordCall(name: string, caller: "cron" | "request", failed: boolean): Promise<void>;
  getCommentEvent(id: string): Promise<CommentEvent | null>;
  claimReply(eventId: string, userId: string, text: string): Promise<string | null>;
  finishReply(
    replyId: string,
    result:
      | { status: "sent"; recipientId: string; messageId: string }
      | { status: "failed" | "unknown"; error: string },
  ): Promise<void>;
};

/** A job from message_queue, leased to one worker. */
export type QueuedMessage = {
  id: string;
  attempt: number;
  accountId: string;
  eventId: string | null;
  type: string;
  commentId: string;
  text: string;
};

/** What one attempt led to. Never "accepted" without Meta's ID. */
export type SendResult = {
  /** Metadata only: no token, text or username. */
  details: Record<string, unknown>;
  /** Meta reported a rate limit: send nothing before this. */
  pauseUntil: string | null;
} & (
  | { status: "accepted"; messageId: string; recipientId: string | null }
  | { status: "failed" | "expired"; code: string; error: string; retryAt: string | null }
  | { status: "uncertain"; code: string; error: string }
);

export type MediaSyncResult = {
  status: "completed" | "partial" | "failed";
  error: string | null;
  retryAt: string | null;
  captionsAvailable: boolean;
  /** Only when every page was read and understood. */
  markMissing: boolean;
  /** Oldest post Meta could return, when its 10,000-post limit was reached. */
  coversFrom: string | null;
};

export type WebhookAccount = { accountId: string; igUserId: string; username: string };

/** One item of accept_webhook_events(). */
export type AcceptedEvent = {
  field: string;
  account_id: string | null;
  ig_entry_id: string;
  dedupe_key: string;
  payload: Record<string, unknown>;
  occurred_at: string | null;
  /** Why nothing should act on it, or null. */
  ignored: string | null;
  /** The same for code and filters. */
  reason_code: string | null;
  /** The sender deleted it: erase what was stored. */
  deleted: boolean;
};

export type Deps = {
  store: Store;
  meta: MetaClient;
  config: {
    /** Meta App Secret used to sign webhooks under Unified Login. */
    webhookSecrets: { name: string; value: string }[];
    verifyToken: string;
    /** An origin checked by parseSiteUrl(). */
    siteUrl: string;
    /** Null when CRON_SECRET isn't set: scheduled calls are then refused. */
    cronSecret: string | null;
    redirectUri: string;
    /** Server-side System User credentials for single-account initialization. */
    systemUser: { igAccountId: string | null; accessToken: string | null };
  };
  now: () => Date;
  /** Keeps working on a promise after the response was sent. */
  background: (work: Promise<unknown>) => void;
};

export type ApiBody<T = unknown> =
  { ok: true; data: T } | { ok: false; error: string; meta?: MetaErrorDetails };
