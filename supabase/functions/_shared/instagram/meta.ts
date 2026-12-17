// Client for Meta's "Instagram API with Instagram Login".
//
// Hosts: www.instagram.com (login), api.instagram.com (code exchange) and
// graph.instagram.com (everything else). graph.facebook.com belongs to Facebook
// Login, whose tokens and IDs don't work here: never add it to this file.
//
// Docs: https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login

export const REQUIRED_PERMISSIONS = [
  "instagram_business_basic",
  "instagram_business_manage_comments",
  "instagram_business_manage_messages",
] as const;

export type MetaErrorDetails = {
  httpStatus: number;
  message: string;
  type?: string;
  code?: number;
  subcode?: number;
  traceId?: string;
  /** From Meta's usage header or Retry-After: minutes until calls are allowed again. */
  retryAfterMinutes?: number;
};

export type MediaItem = {
  ig_media_id: string;
  caption: string | null;
  media_type: string;
  media_product_type: string | null;
  thumbnail_url: string | null;
  media_url: string | null;
  permalink: string | null;
  published_at: string | null;
  is_comment_enabled: boolean | null;
};
export type MediaPage = {
  items: MediaItem[];
  /** Entries without a usable ID or with a type we don't know. */
  skipped: number;
  /** Cursor for the next page, or null on the last one. */
  after: string | null;
  /** How much of the rate limit is used, from 0 to 100 or more. */
  usedPercent: number;
  retryAfterMinutes: number;
};

/** Meta answered with an error. */
export class MetaApiError extends Error {
  constructor(readonly details: MetaErrorDetails) {
    super(details.message);
  }
}
/** No usable answer: the request may or may not have taken effect. */
export class MetaNoAnswerError extends Error {}

type Fetch = typeof fetch;
type Dict = Record<string, unknown>;
const isDict = (v: unknown): v is Dict => typeof v === "object" && v !== null && !Array.isArray(v);

/** Meta documents some responses as {data: [{...}]} and others flat. */
function unwrap(body: Dict): Dict {
  return Array.isArray(body.data) && isDict(body.data[0]) ? body.data[0] : body;
}

function str(body: Dict, key: string): string {
  const value = body[key];
  if (typeof value === "string" && value !== "") return value;
  throw new MetaNoAnswerError(`Meta's response has no usable "${key}"`);
}

/** IDs can exceed 2^53, so a JSON number may already be rounded. */
function id(body: Dict, key: string): string {
  const value = body[key];
  if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
  return str(body, key);
}

const optional = (value: unknown) =>
  typeof value === "string" && value !== "" ? value : undefined;

/** Retry-After is seconds or a date. Meta doesn't document it, but it's standard HTTP. */
function readRetryAfter(value: string | null): number {
  if (!value) return 0;
  const seconds = /^\d+$/.test(value.trim())
    ? Number(value)
    : (Date.parse(value) - Date.now()) / 1000;
  // A day is the longest window Meta's limits use.
  return seconds > 0 ? Math.min(Math.ceil(seconds / 60), 24 * 60) : 0;
}

/**
 * Rate-limit usage from X-Business-Use-Case-Usage (per account) and X-App-Usage.
 * The values are percentages; the wait is in minutes.
 */
function readUsage(headers: Headers) {
  let usedPercent = 0;
  let retryAfterMinutes = readRetryAfter(headers.get("retry-after"));
  for (const name of ["x-business-use-case-usage", "x-app-usage"]) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(headers.get(name) ?? "{}");
    } catch {
      continue;
    }
    if (!isDict(parsed)) continue;
    for (const entry of [parsed, ...Object.values(parsed).flat()].filter(isDict)) {
      for (const key of ["call_count", "total_cputime", "total_time"]) {
        usedPercent = Math.max(usedPercent, Number(entry[key]) || 0);
      }
      retryAfterMinutes = Math.max(
        retryAfterMinutes,
        Number(entry.estimated_time_to_regain_access) || 0,
      );
    }
  }
  return { usedPercent, retryAfterMinutes };
}

const https = (value: unknown) => {
  const url = optional(value);
  return url?.startsWith("https://") ? url : null;
};

function toMediaItem(m: Dict): MediaItem | null {
  if (typeof m.id !== "string" || !/^[0-9_]{1,64}$/.test(m.id)) return null;
  if (!["VIDEO", "IMAGE", "CAROUSEL_ALBUM"].includes(String(m.media_type))) return null;
  const link = https(m.permalink);
  const permalink = link && /^https:\/\/(www\.)?instagram\.com\//.test(link) ? link : null;
  const reported = String(m.media_product_type);
  const published = new Date(String(m.timestamp));
  return {
    ig_media_id: m.id,
    caption: optional(m.caption)?.slice(0, 2200) ?? null,
    media_type: String(m.media_type),
    // Not documented for Instagram Login, so fall back to the /reel/ permalink.
    media_product_type: ["AD", "FEED", "STORY", "REELS"].includes(reported)
      ? reported
      : m.media_type === "VIDEO" && permalink && /\.com\/([^/]+\/)?reel\//.test(permalink)
        ? "REELS"
        : null,
    thumbnail_url: https(m.thumbnail_url),
    media_url: https(m.media_url),
    permalink,
    published_at: Number.isNaN(published.getTime()) ? null : published.toISOString(),
    is_comment_enabled: typeof m.is_comment_enabled === "boolean" ? m.is_comment_enabled : null,
  };
}

export type MetaClient = ReturnType<typeof createMetaClient>;

export function createMetaClient(config: {
  appId: string;
  appSecret: string;
  version: string;
  fetch: Fetch;
}) {
  const graph = `https://graph.instagram.com/${config.version}`;

  /** `secrets` are removed from error text: Meta can echo a bad token back. */
  async function request(url: string, init: RequestInit, secrets: string[]) {
    const redact = (text: string) =>
      secrets.reduce((t, secret) => (secret ? t.replaceAll(secret, "[hidden]") : t), text);

    let response: Response;
    let body: unknown;
    try {
      response = await config.fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
      body = JSON.parse(await response.text());
    } catch {
      // Never use the original error: its text contains the URL and token.
      throw new MetaNoAnswerError("Meta didn't return a usable answer");
    }
    if (!isDict(body)) throw new MetaNoAnswerError("Meta's response wasn't an object");

    // Graph errors are {error: {...}}; the login host returns flat error_* keys.
    const error = isDict(body.error) ? body.error : null;
    if (error || !response.ok || "error_message" in body) {
      const source = error ?? body;
      const number = (value: unknown) => (typeof value === "number" ? value : undefined);
      throw new MetaApiError({
        httpStatus: response.status,
        message: redact(
          optional(source.message) ?? optional(source.error_message) ?? `HTTP ${response.status}`,
        ),
        type: optional(source.type) ?? optional(source.error_type),
        code: number(source.code),
        subcode: number(source.error_subcode),
        traceId: optional(source.fbtrace_id),
        retryAfterMinutes: readUsage(response.headers).retryAfterMinutes || undefined,
      });
    }
    return { body, headers: response.headers };
  }
  const call = async (url: string, init: RequestInit, secrets: string[]) =>
    (await request(url, init, secrets)).body;

  const postJson = (url: string, body: unknown, accessToken: string) =>
    request(
      url,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      [accessToken],
    );

  const query = (url: string, params: Record<string, string>) =>
    `${url}?${new URLSearchParams(params)}`;

  const token = (body: Dict) => {
    const seconds = body.expires_in;
    if (typeof seconds !== "number" || seconds <= 0) {
      throw new MetaNoAnswerError('Meta\'s response has no usable "expires_in"');
    }
    return { accessToken: str(body, "access_token"), expiresInSeconds: seconds };
  };

  return {
    authorizeUrl(redirectUri: string, state: string): string {
      return query("https://www.instagram.com/oauth/authorize", {
        client_id: config.appId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: REQUIRED_PERMISSIONS.join(","),
        state,
        // Show the account chooser instead of silently using a personal login.
        force_reauth: "true",
        enable_fb_login: "false",
      });
    },

    /** Code (valid 1 hour, single use) to a 1-hour token. */
    async exchangeCode(code: string, redirectUri: string) {
      const form = new FormData();
      form.set("client_id", config.appId);
      form.set("client_secret", config.appSecret);
      form.set("grant_type", "authorization_code");
      form.set("redirect_uri", redirectUri);
      form.set("code", code);
      const body = unwrap(
        await call("https://api.instagram.com/oauth/access_token", { method: "POST", body: form }, [
          config.appSecret,
          code,
        ]),
      );
      const raw = body.permissions;
      const permissions = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : [];
      return {
        accessToken: str(body, "access_token"),
        permissions: permissions.map((p) => String(p).trim()).filter(Boolean),
      };
    },

    /** 1-hour token to a 60-day token. */
    async exchangeForLongLived(accessToken: string) {
      const url = query("https://graph.instagram.com/access_token", {
        grant_type: "ig_exchange_token",
        client_secret: config.appSecret,
        access_token: accessToken,
      });
      return token(await call(url, {}, [accessToken, config.appSecret]));
    },

    /** Only for tokens at least 24 hours old that haven't expired. */
    async refresh(accessToken: string) {
      const url = query("https://graph.instagram.com/refresh_access_token", {
        grant_type: "ig_refresh_token",
        access_token: accessToken,
      });
      return token(await call(url, {}, [accessToken]));
    },

    async getAccount(accessToken: string) {
      const url = query(`${graph}/me`, {
        fields: "user_id,username,name,account_type,profile_picture_url",
        access_token: accessToken,
      });
      const body = unwrap(await call(url, {}, [accessToken]));
      return {
        igUserId: id(body, "user_id"),
        username: str(body, "username"),
        name: optional(body.name) ?? null,
        accountType: optional(body.account_type)?.toUpperCase() ?? null,
        pictureUrl: optional(body.profile_picture_url) ?? null,
      };
    },

    /**
     * One page of the account's own posts, newest first. Meta's reference marks
     * caption and media_product_type as Facebook Login only, so callers can
     * leave them out when Meta refuses them.
     */
    async getMediaPage(
      igUserId: string,
      accessToken: string,
      options: { limit: number; after?: string; allFields: boolean },
    ): Promise<MediaPage> {
      const url = query(`${graph}/${igUserId}/media`, {
        fields: [
          "id,media_type,permalink,thumbnail_url,media_url,timestamp,is_comment_enabled",
          ...(options.allFields ? ["caption,media_product_type"] : []),
        ].join(","),
        limit: String(options.limit),
        ...(options.after ? { after: options.after } : {}),
        access_token: accessToken,
      });
      const { body, headers } = await request(url, {}, [accessToken]);
      if (!Array.isArray(body.data)) {
        throw new MetaNoAnswerError("Meta's response has no list of posts");
      }
      const items = body.data.map((m) => (isDict(m) ? toMediaItem(m) : null));
      const kept = items.filter((item) => item !== null);

      // Only a missing "next" means the last page. Its address is never opened:
      // we take the cursor and build our own request.
      const paging = isDict(body.paging) ? body.paging : {};
      const next = optional(paging.next);
      let after: string | null = null;
      if (next) {
        const cursors = isDict(paging.cursors) ? paging.cursors : {};
        after =
          optional(cursors.after) ??
          (URL.canParse(next) ? new URL(next).searchParams.get("after") : null);
        if (!after) throw new MetaNoAnswerError("Meta's next page has no cursor");
      }
      return { items: kept, skipped: items.length - kept.length, after, ...readUsage(headers) };
    },

    async subscribe(igUserId: string, fields: readonly string[], accessToken: string) {
      const url = query(`${graph}/${igUserId}/subscribed_apps`, {
        subscribed_fields: fields.join(","),
        access_token: accessToken,
      });
      const body = await call(url, { method: "POST" }, [accessToken]);
      if (body.success !== true) {
        throw new MetaNoAnswerError("Meta didn't confirm the subscription");
      }
    },

    async getComment(commentId: string, accessToken: string) {
      const url = query(`${graph}/${commentId}`, {
        fields: "id,text,timestamp",
        access_token: accessToken,
      });
      const body = await call(url, {}, [accessToken]);
      return { id: id(body, "id"), timestamp: str(body, "timestamp") };
    },

    /** One message per comment, within 7 days of the comment. Returns once Meta accepted it. */
    async sendPrivateReply(igUserId: string, commentId: string, text: string, accessToken: string) {
      const { body, headers } = await postJson(
        `${graph}/${igUserId}/messages`,
        { recipient: { comment_id: commentId }, message: { text } },
        accessToken,
      );
      return {
        messageId: id(body, "message_id"),
        recipientId: id(body, "recipient_id"),
        usage: readUsage(headers),
      };
    },

    /**
     * Public reply under a comment. Not possible for hidden comments or live
     * videos; a reply to a reply is added to the top-level comment.
     */
    async replyToComment(commentId: string, text: string, accessToken: string) {
      const { body, headers } = await postJson(
        `${graph}/${commentId}/replies`,
        { message: text },
        accessToken,
      );
      return { messageId: id(body, "id"), usage: readUsage(headers) };
    },
  };
}
