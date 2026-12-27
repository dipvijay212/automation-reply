// Client for Meta's "Instagram API with Unified Login" via graph.facebook.com.
//
// Hosts: www.facebook.com (OAuth dialog) and graph.facebook.com (API, token
// inspection, media, comments, subscriptions, private/public replies).
// Legacy Instagram Login hosts (graph.instagram.com / api.instagram.com) and
// instagram_business_* scopes are not used.
//
// Docs: https://developers.facebook.com/docs/instagram-platform/instagram-api-with-unified-login

export const REQUIRED_PERMISSIONS = [
  "instagram_basic",
  "instagram_manage_comments",
  "instagram_manage_messages",
] as const;

/** Extra Unified Login permission required for publishing Reels via Content Studio. */
export const CONTENT_PUBLISH_PERMISSION = "instagram_content_publish" as const;

export type PublishingLimitResult = {
  quotaUsage: number;
  quotaTotal: number;
  quotaDurationSeconds: number;
};

export type ContainerStatusResult = {
  id: string;
  statusCode: "EXPIRED" | "ERROR" | "FINISHED" | "IN_PROGRESS" | "PUBLISHED" | string;
  status: string | null;
};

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

export type MediaCommentItem = {
  id: string;
  text: string | null;
  timestamp: string | null;
  username: string | null;
  /** The commenter's Instagram-scoped ID. */
  fromId: string | null;
  parentId: string | null;
};

export type DebugTokenResult = {
  isValid: boolean;
  appId: string | null;
  tokenType: string | null;
  expiresAt: string | null;
  scopes: string[];
  targetIds: string[];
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

/** Meta documents some responses as {data: {...}} or {data: [{...}]} and others flat. */
function unwrap(body: Dict): Dict {
  if (Array.isArray(body.data) && isDict(body.data[0])) return body.data[0];
  if (isDict(body.data)) return body.data;
  return body;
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

/** Retry-After is seconds or a date. */
function readRetryAfter(value: string | null): number {
  if (!value) return 0;
  const seconds = /^\d+$/.test(value.trim())
    ? Number(value)
    : (Date.parse(value) - Date.now()) / 1000;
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
  configId?: string | null;
  version: string;
  fetch: Fetch;
}) {
  const graph = `https://graph.facebook.com/${config.version}`;

  /** `secrets` are removed from error text: Meta can echo a bad token back. */
  async function request(
    url: string,
    init: RequestInit,
    secrets: string[],
    timeoutMs = 15_000,
  ) {
    const redact = (text: string) =>
      secrets.reduce((t, secret) => (secret ? t.replaceAll(secret, "[hidden]") : t), text);

    let response: Response;
    let body: unknown;
    try {
      response = await config.fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      body = JSON.parse(await response.text());
    } catch {
      // Never use the original error: its text contains the URL and token.
      throw new MetaNoAnswerError("Meta didn't return a usable answer");
    }
    if (!isDict(body)) throw new MetaNoAnswerError("Meta's response wasn't an object");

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

  const getWithToken = (url: string, accessToken: string) =>
    request(url, { headers: { Authorization: `Bearer ${accessToken}` } }, [accessToken]);

  const postJson = (url: string, body: unknown, accessToken: string, timeoutMs = 15_000) =>
    request(
      url,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      [accessToken],
      timeoutMs,
    );

  const query = (url: string, params: Record<string, string>) =>
    `${url}?${new URLSearchParams(params)}`;

  return {
    /** Unified Login (Facebook Login for Business) OAuth URL. */
    authorizeUrl(redirectUri: string, state: string): string {
      if (!config.configId) {
        throw new Error("Missing secret META_CONFIGURATION_ID");
      }
      return query(`https://www.facebook.com/${config.version}/dialog/oauth`, {
        client_id: config.appId,
        config_id: config.configId,
        redirect_uri: redirectUri,
        response_type: "code",
        state,
      });
    },

    /** Exchanges a Unified Login authorization code for an access token. */
    async exchangeCode(code: string, redirectUri: string) {
      const url = query(`${graph}/oauth/access_token`, {
        client_id: config.appId,
        client_secret: config.appSecret,
        redirect_uri: redirectUri,
        code,
      });
      const body = await call(url, {}, [config.appSecret, code]);
      const expiresIn =
        typeof body.expires_in === "number" && body.expires_in > 0 ? body.expires_in : null;
      return {
        accessToken: str(body, "access_token"),
        expiresInSeconds: expiresIn,
      };
    },

    /** Inspects token validity, granted scopes, and expiry via Graph API /debug_token. */
    async debugToken(accessToken: string): Promise<DebugTokenResult> {
      const appToken = `${config.appId}|${config.appSecret}`;
      const url = query(`${graph}/debug_token`, {
        input_token: accessToken,
        access_token: appToken,
      });
      const body = unwrap(await call(url, {}, [accessToken, appToken, config.appSecret]));
      const scopes = Array.isArray(body.scopes)
        ? body.scopes.map((s) => String(s).trim()).filter(Boolean)
        : [];
      const targetIds = Array.isArray(body.granular_scopes)
        ? body.granular_scopes
            .filter(isDict)
            .flatMap((g) => (Array.isArray(g.target_ids) ? g.target_ids : []))
            .map((t) => String(t).trim())
            .filter((t) => /^\d{1,32}$/.test(t))
        : [];
      const expiresAt =
        typeof body.expires_at === "number" && body.expires_at > 0
          ? new Date(body.expires_at * 1000).toISOString()
          : null;
      return {
        isValid: body.is_valid === true,
        appId: optional(body.app_id) ?? null,
        tokenType: optional(body.type) ?? null,
        expiresAt,
        scopes,
        targetIds: [...new Set(targetIds)],
      };
    },

    /** Fetches the connected IG Professional Account profile via graph.facebook.com. */
    async getAccount(igUserId: string, accessToken: string) {
      const url = query(`${graph}/${igUserId}`, {
        fields: "id,username,name,profile_picture_url",
      });
      const { body } = await getWithToken(url, accessToken);
      const data = unwrap(body);
      return {
        igUserId: id(data, "id"),
        username: str(data, "username"),
        name: optional(data.name) ?? null,
        // graph.facebook.com IGUser does not expose account_type (#100 nonexisting field).
        accountType: null as string | null,
        pictureUrl: optional(data.profile_picture_url) ?? null,
      };
    },

    /** One page of the account's own posts and reels, newest first. */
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
      });
      const { body, headers } = await getWithToken(url, accessToken);
      if (!Array.isArray(body.data)) {
        throw new MetaNoAnswerError("Meta's response has no list of posts");
      }
      const items = body.data.map((m) => (isDict(m) ? toMediaItem(m) : null));
      const kept = items.filter((item) => item !== null);

      // Never follow an external paging.next URL directly; extract only its cursor.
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

    /** Fetches recent top-level comments on a specific media item, newest first. */
    async getMediaComments(
      igMediaId: string,
      accessToken: string,
      limit = 25,
    ): Promise<MediaCommentItem[]> {
      const url = query(`${graph}/${igMediaId}/comments`, {
        fields: "id,text,timestamp,username,from,parent_id",
        limit: String(limit),
      });
      const { body } = await getWithToken(url, accessToken);
      if (!Array.isArray(body.data)) {
        throw new MetaNoAnswerError("Meta's response has no list of comments");
      }
      return body.data
        .filter(isDict)
        .filter((c) => typeof c.id === "string" && c.id !== "")
        .map((c) => {
          const from = isDict(c.from) ? c.from : {};
          return {
            id: String(c.id),
            text: optional(c.text) ?? null,
            timestamp: optional(c.timestamp) ?? null,
            username: optional(from.username) ?? optional(c.username) ?? null,
            fromId: optional(from.id) ?? null,
            parentId: optional(c.parent_id) ?? null,
          };
        });
    },

    async subscribe(igUserId: string, fields: readonly string[], accessToken: string) {
      const url = query(`${graph}/${igUserId}/subscribed_apps`, {
        subscribed_fields: fields.join(","),
      });
      const { body } = await request(
        url,
        { method: "POST", headers: { Authorization: `Bearer ${accessToken}` } },
        [accessToken],
      );
      if (body.success !== true) {
        throw new MetaNoAnswerError("Meta didn't confirm the subscription");
      }
    },

    async getComment(commentId: string, accessToken: string) {
      const url = query(`${graph}/${commentId}`, { fields: "id,text,timestamp" });
      const { body } = await getWithToken(url, accessToken);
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

    /** Reads the rolling 24-hour API publishing quota for an IG professional account. */
    async getPublishingLimit(
      igUserId: string,
      accessToken: string,
    ): Promise<PublishingLimitResult> {
      const url = query(`${graph}/${igUserId}/content_publishing_limit`, {
        fields: "config,quota_usage",
      });
      const { body } = await getWithToken(url, accessToken);
      const data = unwrap(body);
      const config = isDict(data.config) ? data.config : {};
      return {
        quotaUsage: Number(data.quota_usage) || 0,
        quotaTotal: Number(config.quota_total) || 100,
        quotaDurationSeconds: Number(config.quota_duration) || 86400,
      };
    },

    /** Step 1 of Reel publishing: creates an async REELS media container from a public HTTPS video_url. */
    async createReelContainer(
      igUserId: string,
      params: {
        videoUrl: string;
        caption?: string | null;
        shareToFeed?: boolean;
        thumbOffsetMs?: number | null;
      },
      accessToken: string,
    ) {
      const payload: Record<string, unknown> = {
        media_type: "REELS",
        video_url: params.videoUrl,
        share_to_feed: params.shareToFeed ?? true,
      };
      if (params.caption && params.caption.trim() !== "") {
        payload.caption = params.caption.slice(0, 2200);
      }
      if (typeof params.thumbOffsetMs === "number" && params.thumbOffsetMs >= 0) {
        payload.thumb_offset = Math.round(params.thumbOffsetMs);
      }
      const { body, headers } = await postJson(`${graph}/${igUserId}/media`, payload, accessToken);
      return { containerId: id(body, "id"), usage: readUsage(headers) };
    },

    /** Step 2 of Reel publishing: polls container processing status. */
    async getContainerStatus(
      containerId: string,
      accessToken: string,
    ): Promise<ContainerStatusResult> {
      const url = query(`${graph}/${containerId}`, { fields: "status_code,status" });
      const { body } = await getWithToken(url, accessToken);
      const data = unwrap(body);
      return {
        id: optional(data.id) ?? containerId,
        statusCode: optional(data.status_code) ?? "IN_PROGRESS",
        status: optional(data.status) ?? null,
      };
    },

    /** Step 3 of Reel publishing: publishes a FINISHED container to Instagram (60s timeout for Reels). */
    async publishMedia(igUserId: string, creationId: string, accessToken: string) {
      const { body, headers } = await postJson(
        `${graph}/${igUserId}/media_publish`,
        { creation_id: creationId },
        accessToken,
        60_000,
      );
      return { mediaId: id(body, "id"), usage: readUsage(headers) };
    },

    /** Fetches permanent metadata (permalink, timestamp, caption) for a newly published media ID. */
    async getMediaDetails(igMediaId: string, accessToken: string) {
      const url = query(`${graph}/${igMediaId}`, {
        fields: "id,permalink,timestamp,caption",
      });
      const { body } = await getWithToken(url, accessToken);
      const data = unwrap(body);
      const link = https(data.permalink);
      const permalink = link && /^https:\/\/(www\.)?instagram\.com\//.test(link) ? link : null;
      const published = data.timestamp ? new Date(String(data.timestamp)) : null;
      return {
        igMediaId: id(data, "id"),
        permalink,
        publishedAt:
          published && !Number.isNaN(published.getTime()) ? published.toISOString() : null,
        caption: optional(data.caption)?.slice(0, 2200) ?? null,
      };
    },
  };
}
