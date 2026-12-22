import { hmacSha256, safeEqual, sha256 } from "./http.ts";
import type { AcceptedEvent, Deps, WebhookAccount } from "./types.ts";
import { runWorker } from "./worker.ts";

const MAX_BYTES = 5 * 1024 * 1024;
/** Comments hold at most 2,200 characters, messages 1,000 bytes. */
const MAX_TEXT = 2200;
type Dict = Record<string, unknown>;
const isDict = (v: unknown): v is Dict => typeof v === "object" && v !== null && !Array.isArray(v);
const list = (value: unknown) => (Array.isArray(value) ? value.filter(isDict) : []);
const dict = (value: unknown): Dict => (isDict(value) ? value : {});

/**
 * Meta's webhook. GET answers the verification handshake. POST checks the
 * signature over the raw body, stores the events and answers 200. Meta waits for
 * none of the work: the worker starts in the background, and the scheduled run
 * picks up whatever it doesn't finish.
 */
export async function handleWebhook(request: Request, deps: Deps): Promise<Response> {
  const text = (body: string, status: number) =>
    new Response(body, {
      status,
      headers: { "Content-Type": "text/plain", "X-Content-Type-Options": "nosniff" },
    });

  if (request.method === "GET") {
    const params = new URL(request.url).searchParams;
    const challenge = params.get("hub.challenge");
    const valid =
      params.get("hub.mode") === "subscribe" &&
      safeEqual(params.get("hub.verify_token") ?? "", deps.config.verifyToken);
    return valid && challenge ? text(challenge, 200) : text("Verification failed", 403);
  }
  if (request.method !== "POST") return text("Method not allowed", 405);

  const raw = await readBody(request);
  if (!raw) return text("Too large", 413);
  const signedWith = await findSigner(request.headers.get("x-hub-signature-256") ?? "", raw, deps);
  if (!signedWith) return text("Invalid signature", 401);

  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return text("Invalid JSON", 400);
  }
  if (!isDict(body) || typeof body.object !== "string" || !Array.isArray(body.entry)) {
    return text("Invalid payload", 400);
  }

  try {
    const found = parseEvents(body);
    const account = found.length > 0 ? await deps.store.getWebhookAccount() : null;
    // Meta may keep sending after a disconnect: acknowledge, but store nothing.
    if (account) {
      const events = await Promise.all(found.map((event) => toStored(event, account, signedWith)));
      await deps.store.acceptEvents(events);
      if (events.some((event) => event.field === "comments" && !event.ignored)) {
        deps.background(runWorker(deps));
      }
    }
    return text("OK", 200);
  } catch (error) {
    // Not stored: a non-200 answer makes Meta deliver it again.
    console.error("[instagram-webhook]", error instanceof Error ? error.message : "unknown");
    return text("Try again", 500);
  }
}

/** The raw bytes, or null when there are too many. Anyone can post here. */
async function readBody(request: Request): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const raw = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    raw.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return raw;
}

async function findSigner(header: string, raw: Uint8Array<ArrayBuffer>, deps: Deps) {
  let signer: string | null = null;
  for (const secret of deps.config.webhookSecrets) {
    if (safeEqual(header, `sha256=${await hmacSha256(secret.value, raw)}`)) signer = secret.name;
  }
  return signer;
}

export type ParsedEvent = {
  field: "comments" | "live_comments" | "messages" | "messaging_postbacks";
  entryId: string;
  /** The business account this event claims to belong to. */
  accountIgId: string;
  fromId: string | null;
  fromUsername: string | null;
  /** Sent by the account itself, according to Meta. */
  echo: boolean;
  deleted: boolean;
  /** Identifies the event across repeated deliveries. */
  identity: string;
  occurredAt: string | null;
  /** Only what the app needs: no attachment addresses, for example. */
  value: Dict & { id: string };
};

const GRAPH_ID = /^\d{1,64}$/;
/** Becomes part of a Graph API path later. */
const COMMENT_ID = /^[\w-]{1,100}$/;
const MESSAGE_ID = /^[\x21-\x7e]{1,1000}$/;
const graphId = (value: unknown) =>
  typeof value === "string" && GRAPH_ID.test(value) ? value : null;

/** Text that Postgres can store: no NUL characters or broken surrogate pairs. */
const clean = (value: unknown, max = MAX_TEXT) =>
  typeof value === "string"
    ? value
        .slice(0, max)
        .replaceAll("\0", "")
        .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "")
    : null;

/** Meta uses seconds in some events and milliseconds in others. */
function time(value: unknown): string | null {
  const number = Number(value);
  if (!(number > 1e9) || number > 1e13) return null;
  return new Date(number < 1e11 ? number * 1000 : number).toISOString();
}

/**
 * Supported events in a delivery; anything else is skipped. Meta documents
 * `field` and `value` directly on the entry, and elsewhere inside `changes`.
 * Messages come in `messaging`, but as `value` in the dashboard's tests.
 */
export function parseEvents(body: Dict): ParsedEvent[] {
  if (body.object !== "instagram") return [];
  return list(body.entry).flatMap((entry) => {
    const entryId = graphId(entry.id);
    if (!entryId) return [];
    const found = list(entry.messaging).map((item) => parseMessaging(entryId, entry.time, item));
    for (const { field, value } of [entry, ...list(entry.changes)]) {
      if (!isDict(value)) continue;
      if (field === "comments" || field === "live_comments") {
        found.push(parseComment(entryId, entry.time, field, value));
      } else if (field === "messages" || field === "messaging_postbacks") {
        found.push(parseMessaging(entryId, entry.time, value));
      }
    }
    return found.filter((event) => event !== null);
  });
}

function parseComment(
  entryId: string,
  sentAt: unknown,
  field: "comments" | "live_comments",
  value: Dict,
): ParsedEvent | null {
  // Meta's two documented formats name it differently.
  const id = value.id ?? value.comment_id;
  if (typeof id !== "string" || !COMMENT_ID.test(id)) return null;
  const from = dict(value.from);
  const media = dict(value.media);
  const fromId = graphId(from.id);
  const fromUsername = clean(from.username, 100);
  return {
    field,
    entryId,
    accountIgId: entryId,
    fromId,
    fromUsername,
    echo: false,
    deleted: false,
    identity: `comment:${entryId}:${id}`,
    occurredAt: time(sentAt),
    value: {
      id,
      text: clean(value.text),
      from: { id: fromId, username: fromUsername },
      media: {
        id: graphId(media.id),
        original_media_id: graphId(media.original_media_id),
        media_product_type: clean(media.media_product_type, 30),
      },
      parent_id:
        typeof value.parent_id === "string" && COMMENT_ID.test(value.parent_id)
          ? value.parent_id
          : null,
    },
  };
}

/**
 * A comment read from the Graph API instead of delivered by a webhook, in the
 * same shape and with the same identity, so a later webhook delivery of it is
 * only counted as a repeat.
 */
export function polledComment(
  accountIgId: string,
  mediaId: string,
  item: {
    id: string;
    text: string | null;
    timestamp: string | null;
    username: string | null;
    fromId: string | null;
    parentId: string | null;
  },
): ParsedEvent | null {
  if (!GRAPH_ID.test(accountIgId) || !GRAPH_ID.test(mediaId) || !COMMENT_ID.test(item.id)) {
    return null;
  }
  const fromId = graphId(item.fromId);
  const fromUsername = clean(item.username, 100);
  return {
    field: "comments",
    entryId: accountIgId,
    accountIgId,
    fromId,
    fromUsername,
    echo: false,
    deleted: false,
    identity: `comment:${accountIgId}:${item.id}`,
    occurredAt: graphTime(item.timestamp),
    value: {
      id: item.id,
      text: clean(item.text),
      from: { id: fromId, username: fromUsername },
      media: { id: mediaId, original_media_id: null, media_product_type: null },
      parent_id: item.parentId && COMMENT_ID.test(item.parentId) ? item.parentId : null,
    },
  };
}

/** Graph API times look like 2026-12-22T09:37:22+0000. */
export function graphTime(value: string | null): string | null {
  if (!value) return null;
  const ms = Date.parse(value.replace(/([+-]\d\d)(\d\d)$/, "$1:$2"));
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

function parseMessaging(entryId: string, sentAt: unknown, item: Dict): ParsedEvent | null {
  const sender = graphId(dict(item.sender).id);
  const recipient = graphId(dict(item.recipient).id);
  const message = isDict(item.message) ? item.message : null;
  const body = message ?? (isDict(item.postback) ? item.postback : null);
  if (!sender || !recipient || !body) return null;
  if (typeof body.mid !== "string" || !MESSAGE_ID.test(body.mid)) return null;

  const echo = body.is_echo === true;
  const occurredAt = time(item.timestamp) ?? time(sentAt);
  const base = {
    entryId,
    // One of Meta's examples has another ID in entry.id, so use the participant.
    accountIgId: echo ? sender : recipient,
    fromId: sender,
    fromUsername: null,
    echo,
    occurredAt,
  };
  if (!message) {
    return {
      ...base,
      field: "messaging_postbacks",
      deleted: false,
      // A button can be pressed more than once.
      identity: `postback:${recipient}:${body.mid}:${occurredAt}`,
      value: {
        id: body.mid,
        title: clean(body.title, 200),
        payload: clean(body.payload, 1000),
        from: { id: sender },
      },
    };
  }
  const types = list(body.attachments).map((a) => clean(a.type, 30));
  return {
    ...base,
    field: "messages",
    deleted: body.is_deleted === true,
    identity: `message:${echo ? sender : recipient}:${body.mid}`,
    value: {
      id: body.mid,
      text: clean(body.text),
      from: { id: sender },
      quick_reply: clean(dict(body.quick_reply).payload, 1000),
      attachment_types: types.slice(0, 10),
    },
  };
}

export async function toStored(
  event: ParsedEvent,
  account: WebhookAccount,
  signedWith: string,
): Promise<AcceptedEvent> {
  const ours = event.accountIgId === account.igUserId;
  const own =
    event.echo ||
    event.fromId === account.igUserId ||
    (event.fromUsername !== null && event.fromUsername === account.username);
  const [reason, ignored] = !ours
    ? ["wrong_account", "Not for the connected account (dashboard tests look like this)"]
    : event.deleted
      ? ["deleted", "Deleted by the sender"]
      : own
        ? ["own_comment", "Sent by the connected account itself"]
        : [null, null];
  return {
    field: event.field,
    account_id: ours ? account.accountId : null,
    ig_entry_id: event.entryId,
    // Message IDs are long, so they're hashed.
    dedupe_key: event.identity.startsWith("comment:")
      ? event.identity
      : `${event.identity.split(":")[0]}:${await sha256(event.identity)}`,
    // Personal data only when something may act on it.
    payload: {
      value: ignored ? { id: event.value.id } : event.value,
      signed_with: signedWith,
    },
    occurred_at: event.occurredAt,
    ignored,
    reason_code: reason,
    deleted: ours && event.deleted,
  };
}
