import { beforeEach, describe, expect, it, vi } from "vitest";

import { INSTAGRAM_PERMISSIONS } from "@/lib/constants/domain";

import { handleAccountStatus } from "../../supabase/functions/_shared/instagram/account-status.ts";
import { handleCallback } from "../../supabase/functions/_shared/instagram/callback.ts";
import { handleConnect } from "../../supabase/functions/_shared/instagram/connect.ts";
import { handleDisconnect } from "../../supabase/functions/_shared/instagram/disconnect.ts";
import { sha256 } from "../../supabase/functions/_shared/instagram/http.ts";
import {
  REQUIRED_PERMISSIONS,
  createMetaClient,
} from "../../supabase/functions/_shared/instagram/meta.ts";
import {
  POLL_SOURCE,
  handlePollComments,
} from "../../supabase/functions/_shared/instagram/poll-comments.ts";
import { handleRefreshToken } from "../../supabase/functions/_shared/instagram/refresh-token.ts";
import { parseSiteUrl } from "../../supabase/functions/_shared/instagram/site-url.ts";
import { handleTestReply } from "../../supabase/functions/_shared/instagram/test-reply.ts";
import type {
  CommentEvent,
  Connection,
  Deps,
  Store,
} from "../../supabase/functions/_shared/instagram/types.ts";

/** Edge Function logic with a mocked Graph API and database (Unified Login). */
const NOW = new Date("2026-12-17T10:00:00Z");
const EVENT = "6f1c1f0e-9a51-4f7b-8b3a-1e2d3c4b5a69";
const TOKEN = "EAAG-system-user-secret-token-value";
const IG_ID = "17841423977400980";
const STATE = "a".repeat(64);

const connection: Connection = {
  accountId: "acc",
  connectionId: "conn",
  igUserId: IG_ID,
  username: "deal_khoj212",
  accessToken: TOKEN,
  permissions: [...REQUIRED_PERMISSIONS],
  expiresAt: null,
  refreshedAt: "2026-12-10T00:00:00Z",
  health: "ok",
};

const event: CommentEvent = {
  id: EVENT,
  accountId: "acc",
  field: "comments",
  signatureValid: true,
  status: "received",
  lastError: null,
  commentId: "18000000000000001",
};

type Answer = { status?: number; body?: unknown } | "timeout";
let answers: Record<string, Answer>;
let calls: { url: URL; init: RequestInit }[];
let store: { [K in keyof Store]: ReturnType<typeof vi.fn<Store[K]>> };
let deps: Deps;
let background: Promise<unknown>[];

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  answers = {};
  calls = [];
  background = [];
  store = {
    getAdminId: vi.fn(async (jwt) => (jwt === "admin-jwt" ? "admin" : null)),
    createState: vi.fn(async () => undefined),
    consumeState: vi.fn(async () => ({ expectedIgUserId: null })),
    saveConnection: vi.fn(async () => undefined),
    saveToken: vi.fn(async () => true),
    getConnection: vi.fn(async () => connection),
    saveSubscription: vi.fn(async () => undefined),
    recordHealth: vi.fn(async () => undefined),
    recordPermissionError: vi.fn(async () => undefined),
    disconnect: vi.fn(async () => true),
    beginMediaSync: vi.fn(async () => ({ runId: "run", blocked: null, retryAt: null })),
    saveMedia: vi.fn(async () => true),
    finishMediaSync: vi.fn(async () => undefined),
    getWebhookAccount: vi.fn(async () => ({
      accountId: "acc",
      igUserId: IG_ID,
      username: "deal_khoj212",
    })),
    acceptEvents: vi.fn(async () => undefined),
    listPollMedia: vi.fn(async () => []),
    knownEventKeys: vi.fn(async () => []),
    claimComments: vi.fn(async () => []),
    loadCommentContext: vi.fn(async () => {
      throw new Error("not used");
    }),
    queuePrivateReply: vi.fn(async () => "queued" as const),
    ignoreComment: vi.fn(async () => true),
    retryComment: vi.fn(async () => undefined),
    claimMessage: vi.fn(async () => null),
    beginSend: vi.fn(async () => true),
    finishMessage: vi.fn(async () => "accepted"),
    recordCall: vi.fn(async () => undefined),
    getCommentEvent: vi.fn(async () => event),
    claimReply: vi.fn(async () => "reply"),
    finishReply: vi.fn(async () => undefined),
  };
  const fakeFetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    calls.push({ url, init });
    const answer = answers[`${url.host}${url.pathname}`];
    if (!answer) throw new Error(`Unexpected request to ${url.host}${url.pathname}`);
    if (answer === "timeout") throw new Error(`timed out: ${input}`);
    return Response.json(answer.body, { status: answer.status ?? 200 });
  }) as typeof fetch;
  deps = {
    store,
    meta: createMetaClient({
      appId: "meta-app",
      appSecret: "meta-secret",
      configId: "config-123",
      version: "v27.0",
      fetch: fakeFetch,
    }),
    config: {
      webhookSecrets: [{ name: "META_APP_SECRET", value: "meta-secret" }],
      verifyToken: "verify-me",
      siteUrl: "https://dealkhoj.test",
      cronSecret: "cron-secret",
      redirectUri: "https://ref.supabase.co/functions/v1/instagram-callback",
      systemUser: {
        igAccountId: IG_ID,
        accessToken: TOKEN,
      },
    },
    now: () => NOW,
    background: (work) => void background.push(work),
  };
});

const post = (body: unknown, jwt = "admin-jwt") =>
  new Request("https://fn.test", {
    method: "POST",
    headers: { Authorization: `Bearer ${jwt}` },
    body: JSON.stringify(body),
  });
const metaError = (code: number, message = "Nope", status = 400): Answer => ({
  status,
  body: { error: { message, type: "OAuthException", code, fbtrace_id: "trace" } },
});

it("uses the same Unified Login permission list in the app and the functions", () => {
  expect(INSTAGRAM_PERMISSIONS).toEqual(REQUIRED_PERMISSIONS);
});

describe("instagram-connect (Unified Login)", () => {
  const debugPath = "graph.facebook.com/v27.0/debug_token";
  const accountPath = `graph.facebook.com/v27.0/${IG_ID}`;

  it("refuses anyone but the admin, before reading the token or secrets", async () => {
    for (const action of ["connect_system_user", "authorize", "reel", "subscribe"]) {
      expect((await handleConnect(post({ action }, "viewer"), deps)).status).toBe(401);
    }
    expect(store.getConnection).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it("initializes and stores the System User connection in Vault without returning secrets", async () => {
    store.getConnection.mockResolvedValueOnce(null);
    answers[debugPath] = {
      body: {
        data: {
          is_valid: true,
          app_id: "meta-app",
          type: "SYSTEM_USER",
          expires_at: 0,
          scopes: [...REQUIRED_PERMISSIONS],
        },
      },
    };
    answers[accountPath] = {
      body: {
        id: IG_ID,
        username: "deal_khoj212",
        name: "DealKhoj",
        profile_picture_url: "https://cdn.example/pic.jpg",
      },
    };

    const res = await handleConnect(post({ action: "connect_system_user" }), deps);
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(text).not.toContain(TOKEN);
    expect(JSON.parse(text).data).toEqual({
      connected: true,
      igUserId: IG_ID,
      username: "deal_khoj212",
      permissions: [...REQUIRED_PERMISSIONS],
      missingPermissions: [],
      systemUser: true,
    });
    expect(store.saveConnection).toHaveBeenCalledWith({
      igUserId: IG_ID,
      username: "deal_khoj212",
      name: "DealKhoj",
      pictureUrl: "https://cdn.example/pic.jpg",
      accountType: null,
      permissions: [...REQUIRED_PERMISSIONS],
      accessToken: TOKEN,
      expiresAt: null,
    });
  });

  it("rejects invalid or revoked System User tokens before saving", async () => {
    store.getConnection.mockResolvedValueOnce(null);
    answers[debugPath] = { body: { data: { is_valid: false, scopes: [] } } };
    const res = await handleConnect(post({ action: "connect_system_user" }), deps);
    expect(res.status).toBe(400);
    expect(store.saveConnection).not.toHaveBeenCalled();
  });

  it("starts Unified Login OAuth dialog with config_id and hashed state", async () => {
    const body = await (await handleConnect(post({ action: "authorize" }), deps)).json();
    const url = new URL(body.data.url);
    expect(url.origin + url.pathname).toBe("https://www.facebook.com/v27.0/dialog/oauth");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: "meta-app",
      config_id: "config-123",
      response_type: "code",
      redirect_uri: deps.config.redirectUri,
    });
    const state = url.searchParams.get("state")!;
    expect(store.createState).toHaveBeenCalledWith(await sha256(state), "admin");
  });

  it("picks the newest reel with comments on using graph.facebook.com", async () => {
    const reel = (id: string, extra: object) => ({
      id,
      media_type: "VIDEO",
      permalink: `https://www.instagram.com/reel/${id}/`,
      timestamp: "2026-12-16T00:00:00+0000",
      ...extra,
    });
    answers[`graph.facebook.com/v27.0/${IG_ID}/media`] = {
      body: {
        data: [
          reel("1", { media_type: "IMAGE", permalink: "https://www.instagram.com/p/1/" }),
          reel("2", { is_comment_enabled: false }),
          reel("3", { is_comment_enabled: true }),
        ],
      },
    };
    expect((await handleConnect(post({ action: "reel" }), deps)).status).toBe(200);
    expect(store.saveMedia).toHaveBeenCalledWith(
      "acc",
      null,
      [expect.objectContaining({ ig_media_id: "3", media_product_type: "REELS" })],
      true,
    );
  });

  it("records the subscription only when Meta confirms it", async () => {
    const path = `graph.facebook.com/v27.0/${IG_ID}/subscribed_apps`;
    for (const refusal of [metaError(10), { body: { success: false } }, "timeout"] as Answer[]) {
      answers[path] = refusal;
      expect((await handleConnect(post({ action: "subscribe" }), deps)).status).toBe(502);
    }
    expect(store.saveSubscription).not.toHaveBeenCalled();

    answers[path] = { body: { success: true } };
    expect((await handleConnect(post({ action: "subscribe" }), deps)).status).toBe(200);
    expect(calls.at(-1)!.init.method).toBe("POST");
    expect(calls.at(-1)!.url.searchParams.get("subscribed_fields")).toBe("comments,messages");
    expect(store.saveSubscription).toHaveBeenCalledOnce();
  });

  it("stops on a revoked token or missing permission", async () => {
    store.getConnection.mockResolvedValueOnce({ ...connection, expiresAt: "2026-12-01T00:00:00Z" });
    expect((await handleConnect(post({ action: "reel" }), deps)).status).toBe(409);
    store.getConnection.mockResolvedValueOnce({ ...connection, health: "token_invalid" });
    expect((await handleConnect(post({ action: "reel" }), deps)).status).toBe(409);
    store.getConnection.mockResolvedValueOnce({
      ...connection,
      permissions: ["instagram_basic"],
    });
    const body = await (await handleConnect(post({ action: "subscribe" }), deps)).json();
    expect(body.error).toMatch(/instagram_manage_comments/);
    expect(calls).toHaveLength(0);
  });

  it("passes on Meta errors without leaking secrets or tokens", async () => {
    answers[debugPath] = { body: { data: { is_valid: true, scopes: [...REQUIRED_PERMISSIONS] } } };
    answers[accountPath] = metaError(190, `Malformed access token ${TOKEN}`);
    const text = await (await handleAccountStatus(post({}), deps)).text();
    expect(text).toMatch(/Malformed access token \[hidden\]/);
    answers[accountPath] = "timeout";
    expect(await (await handleAccountStatus(post({}), deps)).text()).not.toContain(TOKEN);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(TOKEN);
  });
});

describe("instagram-callback (Unified Login OAuth)", () => {
  const open = async (query: string) => {
    const response = await handleCallback(new Request(`https://fn.test/cb?${query}`), deps);
    return new URL(response.headers.get("location")!);
  };
  const oauthPath = "graph.facebook.com/v27.0/oauth/access_token";
  const debugPath = "graph.facebook.com/v27.0/debug_token";
  const accountPath = `graph.facebook.com/v27.0/${IG_ID}`;

  beforeEach(() => {
    answers[oauthPath] = { body: { access_token: TOKEN } };
    answers[debugPath] = {
      body: {
        data: {
          is_valid: true,
          expires_at: 0,
          scopes: [...REQUIRED_PERMISSIONS],
          granular_scopes: [{ scope: "instagram_basic", target_ids: [IG_ID] }],
        },
      },
    };
    answers[accountPath] = { body: { id: IG_ID, username: "deal_khoj212" } };
  });

  it("exchanges code via graph.facebook.com, inspects token, and saves to Vault", async () => {
    const url = await open(`code=abc%23_&state=${STATE}`);
    expect(url.href).toBe("https://dealkhoj.test/admin/instagram?result=connected");
    expect(store.saveConnection).toHaveBeenCalledWith(
      expect.objectContaining({ igUserId: IG_ID, accessToken: TOKEN, expiresAt: null }),
    );
  });

  it("does nothing without a valid state", async () => {
    store.consumeState.mockResolvedValue(null);
    expect((await open(`code=abc&state=${STATE}`)).searchParams.get("result")).toBe(
      "invalid_state",
    );
    expect(calls).toHaveLength(0);
  });

  it("reports missing permissions and Meta errors safely", async () => {
    answers[debugPath] = {
      body: {
        data: {
          is_valid: true,
          scopes: ["instagram_basic"],
          granular_scopes: [{ scope: "instagram_basic", target_ids: [IG_ID] }],
        },
      },
    };
    expect((await open(`code=a&state=${STATE}`)).searchParams.get("result")).toBe(
      "missing_permissions",
    );

    answers[oauthPath] = metaError(400, "Matching code not found");
    const url = await open(`code=a&state=${STATE}`);
    expect(url.search).toBe("?result=meta_error&code=400");
  });

  it("ignores redirect tampering and refuses silent account switches", async () => {
    const evil = "&redirect=https://evil.test&next=https://evil.test";
    const url = await open(`code=abc&state=${STATE}${evil}`);
    expect(url.origin + url.pathname).toBe("https://dealkhoj.test/admin/instagram");
    expect(url.href).not.toContain("evil");

    store.consumeState.mockResolvedValue({ expectedIgUserId: "17841400000000009" });
    answers[`graph.facebook.com/v27.0/17841400000000009`] = {
      body: { id: "17841400000000009", username: "other" },
    };
    // Because systemUser.igAccountId isn't overridden here, targetIgId uses expectedIgUserId;
    // simulate Meta returning IG_ID instead to trigger wrong_account guard.
    answers[`graph.facebook.com/v27.0/17841400000000009`] = {
      body: { id: IG_ID, username: "deal_khoj212" },
    };
    expect((await open(`code=a&state=${STATE}`)).searchParams.get("result")).toBe("wrong_account");
  });
});

describe("comment retrieval and test replies", () => {
  const send = (jwt?: string) => handleTestReply(post({ eventId: EVENT }, jwt), deps);
  const messages = `graph.facebook.com/v27.0/${IG_ID}/messages`;
  const sentCalls = () => calls.filter((c) => c.url.pathname.endsWith("/messages"));

  beforeEach(() => {
    answers[`graph.facebook.com/v27.0/${event.commentId}`] = {
      body: { id: event.commentId, text: "price?", timestamp: "2026-12-17T09:00:00+0000" },
    };
    answers[messages] = { body: { recipient_id: "999", message_id: "mid.1" } };
  });

  it("retrieves media comments via graph.facebook.com", async () => {
    answers["graph.facebook.com/v27.0/18153307615605557/comments"] = {
      body: {
        data: [
          {
            id: "c_1",
            text: "LINK",
            timestamp: "2026-12-20T08:00:00+0000",
            username: "buyer",
            from: { id: "555", username: "buyer" },
          },
          { id: "c_2", text: "hi", timestamp: "2026-12-20T09:00:00+0000", username: "other" },
        ],
      },
    };
    const comments = await deps.meta.getMediaComments("18153307615605557", TOKEN, 10);
    expect(comments).toEqual([
      {
        id: "c_1",
        text: "LINK",
        timestamp: "2026-12-20T08:00:00+0000",
        username: "buyer",
        fromId: "555",
        parentId: null,
      },
      {
        id: "c_2",
        text: "hi",
        timestamp: "2026-12-20T09:00:00+0000",
        username: "other",
        fromId: null,
        parentId: null,
      },
    ]);
    expect(calls[0]!.url.searchParams.get("fields")).toBe(
      "id,text,timestamp,username,from,parent_id",
    );
  });

  it("sends one fixed private reply without a link and records Meta IDs", async () => {
    expect((await send()).status).toBe(200);
    const { init, url } = sentCalls()[0]!;
    expect(url.href).toBe(`https://graph.facebook.com/v27.0/${IG_ID}/messages`);
    const body = JSON.parse(init.body as string);
    expect(body.recipient).toEqual({ comment_id: event.commentId });
    expect(body.message.text).not.toMatch(/https?:|www\./);
    expect(store.finishReply).toHaveBeenCalledWith("reply", {
      status: "sent",
      recipientId: "999",
      messageId: "mid.1",
    });
  });

  it("refuses expired, ignored, or already-answered comments and classifies unclear outcomes", async () => {
    answers[`graph.facebook.com/v27.0/${event.commentId}`] = {
      body: { id: event.commentId, timestamp: "2026-12-10T09:59:00+0000" },
    };
    expect((await send()).status).toBe(409);

    answers[`graph.facebook.com/v27.0/${event.commentId}`] = {
      body: { id: event.commentId, timestamp: "2026-12-17T09:00:00+0000" },
    };
    answers[messages] = "timeout";
    expect((await send()).status).toBe(502);
    expect(store.finishReply).toHaveBeenLastCalledWith("reply", {
      status: "unknown",
      error: expect.any(String),
    });
  });
});

describe("connection lifecycle (Unified Login System User)", () => {
  const debugPath = "graph.facebook.com/v27.0/debug_token";
  const accountPath = `graph.facebook.com/v27.0/${IG_ID}`;
  const account = { id: IG_ID, username: "deal_khoj212" };
  const cron = (secret = "cron-secret") =>
    handleRefreshToken(
      new Request("https://fn.test", { method: "POST", headers: { "x-cron-secret": secret } }),
      deps,
    );

  beforeEach(() => {
    answers[debugPath] = {
      body: { data: { is_valid: true, scopes: [...REQUIRED_PERMISSIONS], expires_at: 0 } },
    };
    answers[accountPath] = { body: account };
  });

  it("is for the admin and valid cron secrets only", async () => {
    for (const handle of [handleAccountStatus, handleDisconnect, handleRefreshToken]) {
      expect((await handle(post({}, "viewer"), deps)).status).toBe(401);
    }
    expect((await cron("wrong")).status).toBe(401);
    deps.config.cronSecret = null;
    expect((await cron("")).status).toBe(401);
    expect(store.disconnect).not.toHaveBeenCalled();
  });

  it("validates token via /debug_token and profile without leaking the token", async () => {
    const check = async () => {
      const text = await (await handleAccountStatus(post({}), deps)).text();
      expect(text).not.toContain(TOKEN);
      return JSON.parse(text).data.health;
    };
    expect(await check()).toBe("ok");

    answers[debugPath] = { body: { data: { is_valid: false, scopes: [] } } };
    expect(await check()).toBe("token_invalid");

    answers[debugPath] = { body: { data: { is_valid: true, scopes: ["instagram_basic"] } } };
    expect(await check()).toBe("permission_denied");

    answers[debugPath] = { body: { data: { is_valid: true, scopes: [...REQUIRED_PERMISSIONS] } } };
    answers[accountPath] = metaError(190);
    expect(await check()).toBe("token_invalid");

    answers[accountPath] = "timeout";
    expect(await check()).toBe("unreachable");
  });

  it("verifies System User tokens without calling legacy ig_refresh_token", async () => {
    const adminRes = await (await handleRefreshToken(post({}), deps)).json();
    expect(adminRes.data).toEqual({
      systemUser: true,
      expiresAt: null,
      health: "ok",
      error: null,
    });

    const cronRes = await (await cron()).json();
    expect(cronRes.data).toEqual({
      connected: true,
      refreshed: false,
      systemUser: true,
      health: "ok",
    });
    expect(store.saveToken).not.toHaveBeenCalled();
    expect(calls.every((c) => c.url.host === "graph.facebook.com")).toBe(true);
  });

  it("disconnects without needing Meta", async () => {
    expect((await handleDisconnect(post({}), deps)).status).toBe(200);
    expect(store.disconnect).toHaveBeenCalledOnce();
    expect(calls).toHaveLength(0);
  });
});

describe("comment polling", () => {
  const REEL = "18153307615605557";
  const OTHER = "18087321725396693";
  const cron = (secret = "cron-secret") =>
    new Request("https://fn.test", { method: "POST", headers: { "x-cron-secret": secret } });
  const stored = () => store.acceptEvents.mock.calls[0]![0];

  beforeEach(() => {
    store.listPollMedia.mockResolvedValue([REEL, OTHER]);
    answers[`graph.facebook.com/v27.0/${REEL}/comments`] = {
      body: {
        data: [
          {
            id: "c_new",
            text: "Link",
            timestamp: "2026-12-17T09:50:00+0000",
            from: { id: "555", username: "buyer" },
          },
          {
            id: "c_known",
            text: "price",
            timestamp: "2026-12-17T09:00:00+0000",
            from: { id: "556", username: "seen" },
          },
          {
            id: "c_own",
            text: "Thanks!",
            timestamp: "2026-12-17T09:55:00+0000",
            from: { id: IG_ID, username: "deal_khoj212" },
          },
          // Older than Meta's 7 days for private replies.
          { id: "c_old", text: "link", timestamp: "2026-12-09T09:00:00+0000", username: "late" },
        ],
      },
    };
    answers[`graph.facebook.com/v27.0/${OTHER}/comments`] = { body: { data: [] } };
    store.knownEventKeys.mockImplementation(async (keys) =>
      keys.filter((key) => key === `comment:${IG_ID}:c_known`),
    );
  });

  it("accepts only Cron", async () => {
    expect((await handlePollComments(cron("wrong"), deps)).status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("stores new comments like webhook deliveries and answers them", async () => {
    const response = await handlePollComments(cron(), deps);
    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({ posts: 2, comments: 3, stored: 2 });

    expect(store.knownEventKeys).toHaveBeenCalledWith([
      `comment:${IG_ID}:c_new`,
      `comment:${IG_ID}:c_known`,
      `comment:${IG_ID}:c_own`,
    ]);
    const [fresh, own] = stored();
    expect(fresh).toMatchObject({
      field: "comments",
      account_id: "acc",
      ig_entry_id: IG_ID,
      dedupe_key: `comment:${IG_ID}:c_new`,
      occurred_at: "2026-12-17T09:50:00.000Z",
      ignored: null,
      payload: {
        signed_with: POLL_SOURCE,
        value: {
          id: "c_new",
          text: "Link",
          from: { id: "555", username: "buyer" },
          media: { id: REEL },
        },
      },
    });
    expect(own).toMatchObject({ reason_code: "own_comment", payload: { value: { id: "c_own" } } });
    // The worker ran for the comment that may get a reply.
    expect(store.claimComments).toHaveBeenCalled();
    expect(calls.every((c) => c.url.host === "graph.facebook.com")).toBe(true);
  });

  it("stores nothing when every comment is known, and needs a connected account", async () => {
    store.knownEventKeys.mockImplementation(async (keys) => keys);
    expect((await handlePollComments(cron(), deps)).status).toBe(200);
    expect(store.acceptEvents).not.toHaveBeenCalled();
    expect(store.claimComments).not.toHaveBeenCalled();

    calls = [];
    store.getWebhookAccount.mockResolvedValue(null);
    expect((await handlePollComments(cron(), deps)).status).toBe(200);
    expect(calls).toHaveLength(0);
  });

  it("reports Meta's refusal instead of storing a partial result", async () => {
    answers[`graph.facebook.com/v27.0/${REEL}/comments`] = metaError(10, "Permission denied", 403);
    expect((await handlePollComments(cron(), deps)).status).toBe(502);
    expect(store.acceptEvents).not.toHaveBeenCalled();
  });
});

describe("SITE_URL", () => {
  it("accepts only a plain origin", () => {
    expect(parseSiteUrl("https://dealkhoj.test/")).toBe("https://dealkhoj.test");
    expect(parseSiteUrl("http://localhost:3000")).toBe("http://localhost:3000");
    for (const bad of [
      "dealkhoj.test",
      "http://dealkhoj.test",
      "javascript:alert(1)",
      "https://a@evil.test",
      "https://dealkhoj.test/path",
      "https://dealkhoj.test/?next=https://evil.test",
    ]) {
      expect(() => parseSiteUrl(bad)).toThrow(/SITE_URL/);
    }
  });
});
