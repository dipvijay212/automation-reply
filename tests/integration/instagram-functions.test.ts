import { beforeEach, describe, expect, it, vi } from "vitest";

import { INSTAGRAM_PERMISSIONS } from "@/lib/constants/domain";

import { handleAccountStatus } from "../../supabase/functions/_shared/instagram/account-status.ts";
import { handleCallback } from "../../supabase/functions/_shared/instagram/callback.ts";
import { handleConnect } from "../../supabase/functions/_shared/instagram/connect.ts";
import { sha256 } from "../../supabase/functions/_shared/instagram/http.ts";
import {
  REQUIRED_PERMISSIONS,
  createMetaClient,
} from "../../supabase/functions/_shared/instagram/meta.ts";
import { handleDisconnect } from "../../supabase/functions/_shared/instagram/disconnect.ts";
import { handleRefreshToken } from "../../supabase/functions/_shared/instagram/refresh-token.ts";
import { parseSiteUrl } from "../../supabase/functions/_shared/instagram/site-url.ts";
import { handleTestReply } from "../../supabase/functions/_shared/instagram/test-reply.ts";
import type {
  CommentEvent,
  Connection,
  Deps,
  Store,
} from "../../supabase/functions/_shared/instagram/types.ts";

/** Edge Function logic with a fake Meta and database. Proves nothing about Meta itself. */
const NOW = new Date("2026-12-17T10:00:00Z");
const EVENT = "6f1c1f0e-9a51-4f7b-8b3a-1e2d3c4b5a69";
const TOKEN = "IGAA-secret-token-value";
const IG_ID = "17841400000000001";
const STATE = "a".repeat(64);

const connection: Connection = {
  accountId: "acc",
  connectionId: "conn",
  igUserId: IG_ID,
  username: "dealkhoj",
  accessToken: TOKEN,
  permissions: [...REQUIRED_PERMISSIONS],
  expiresAt: "2027-02-01T00:00:00Z",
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
      username: "dealkhoj",
    })),
    acceptEvents: vi.fn(async () => undefined),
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
      appId: "ig-app",
      appSecret: "ig-secret",
      version: "v27.0",
      fetch: fakeFetch,
    }),
    config: {
      webhookSecrets: [
        { name: "META_APP_SECRET", value: "meta-secret" },
        { name: "INSTAGRAM_APP_SECRET", value: "ig-secret" },
      ],
      verifyToken: "verify-me",
      siteUrl: "https://dealkhoj.test",
      cronSecret: "cron-secret",
      redirectUri: "https://ref.supabase.co/functions/v1/instagram-callback",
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

it("uses the same permission list in the app and the functions", () => {
  expect(INSTAGRAM_PERMISSIONS).toEqual(REQUIRED_PERMISSIONS);
});

describe("instagram-connect", () => {
  it("refuses anyone but the admin, before reading the token", async () => {
    for (const action of ["authorize", "reel", "subscribe"]) {
      expect((await handleConnect(post({ action }, "viewer"), deps)).status).toBe(401);
    }
    expect(store.getConnection).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it("starts an Instagram Login with a hashed, single-use state", async () => {
    const body = await (await handleConnect(post({ action: "authorize" }), deps)).json();
    const url = new URL(body.data.url);
    expect(url.origin + url.pathname).toBe("https://www.instagram.com/oauth/authorize");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: "ig-app",
      response_type: "code",
      redirect_uri: deps.config.redirectUri,
      scope: REQUIRED_PERMISSIONS.join(","),
    });
    const state = url.searchParams.get("state")!;
    expect(store.createState).toHaveBeenCalledWith(await sha256(state), "admin");
  });

  it("picks the newest reel with comments on, using graph.instagram.com", async () => {
    const reel = (id: string, extra: object) => ({
      id,
      media_type: "VIDEO",
      permalink: `https://www.instagram.com/reel/${id}/`,
      timestamp: "2026-12-16T00:00:00+0000",
      ...extra,
    });
    answers[`graph.instagram.com/v27.0/${IG_ID}/media`] = {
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
    const path = `graph.instagram.com/v27.0/${IG_ID}/subscribed_apps`;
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

  it("stops on an expired token or a missing permission", async () => {
    store.getConnection.mockResolvedValueOnce({ ...connection, expiresAt: "2026-12-01T00:00:00Z" });
    expect((await handleConnect(post({ action: "reel" }), deps)).status).toBe(409);
    store.getConnection.mockResolvedValueOnce({ ...connection, health: "token_invalid" });
    expect((await handleConnect(post({ action: "reel" }), deps)).status).toBe(409);
    store.getConnection.mockResolvedValueOnce({
      ...connection,
      permissions: ["instagram_business_basic"],
    });
    const body = await (await handleConnect(post({ action: "subscribe" }), deps)).json();
    expect(body.error).toMatch(/instagram_business_manage_comments/);
    expect(calls).toHaveLength(0);
  });

  it("passes on Meta's error without the token", async () => {
    answers["graph.instagram.com/v27.0/me"] = metaError(190, `Malformed access token ${TOKEN}`);
    const text = await (await handleAccountStatus(post({}), deps)).text();
    expect(text).toMatch(/Malformed access token \[hidden\]/);
    answers["graph.instagram.com/v27.0/me"] = "timeout";
    expect(await (await handleAccountStatus(post({}), deps)).text()).not.toContain(TOKEN);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(TOKEN);
  });
});

describe("instagram-callback", () => {
  const open = async (query: string) => {
    const response = await handleCallback(new Request(`https://fn.test/cb?${query}`), deps);
    return new URL(response.headers.get("location")!);
  };
  const account = { user_id: IG_ID, username: "dealkhoj", account_type: "Business" };
  beforeEach(() => {
    answers["api.instagram.com/oauth/access_token"] = {
      body: {
        data: [
          { access_token: "short", user_id: "1", permissions: REQUIRED_PERMISSIONS.join(",") },
        ],
      },
    };
    answers["graph.instagram.com/access_token"] = {
      body: { access_token: TOKEN, token_type: "bearer", expires_in: 5_184_000 },
    };
    answers["graph.instagram.com/v27.0/me"] = { body: { data: [account] } };
  });

  it("saves the professional account ID and long-lived token", async () => {
    const url = await open(`code=abc%23_&state=${STATE}`);
    expect(url.href).toBe("https://dealkhoj.test/admin/instagram?result=connected");
    expect((calls[0]!.init.body as FormData).get("code")).toBe("abc");
    expect(store.saveConnection).toHaveBeenCalledWith(
      expect.objectContaining({ igUserId: IG_ID, accountType: "BUSINESS", accessToken: TOKEN }),
    );
  });

  it("also reads the flat response shape", async () => {
    answers["api.instagram.com/oauth/access_token"] = {
      body: { access_token: "short", permissions: [...REQUIRED_PERMISSIONS] },
    };
    answers["graph.instagram.com/v27.0/me"] = { body: account };
    expect((await open(`code=abc&state=${STATE}`)).searchParams.get("result")).toBe("connected");
  });

  it("does nothing without a valid state", async () => {
    store.consumeState.mockResolvedValue(null);
    expect((await open(`code=abc&state=${STATE}`)).searchParams.get("result")).toBe(
      "invalid_state",
    );
    expect((await open("code=abc")).searchParams.get("result")).toBe("invalid_state");
    expect(calls).toHaveLength(0);
  });

  it("reports cancelled logins, personal accounts, missing permissions and Meta errors", async () => {
    expect((await open(`error=access_denied&state=${STATE}`)).searchParams.get("result")).toBe(
      "denied",
    );

    answers["graph.instagram.com/v27.0/me"] = { body: { ...account, account_type: undefined } };
    expect((await open(`code=a&state=${STATE}`)).searchParams.get("result")).toBe(
      "not_professional",
    );
    expect(store.saveConnection).not.toHaveBeenCalled();

    answers["graph.instagram.com/v27.0/me"] = { body: account };
    answers["api.instagram.com/oauth/access_token"] = {
      body: { access_token: "short", permissions: "instagram_business_basic" },
    };
    expect((await open(`code=a&state=${STATE}`)).searchParams.get("result")).toBe(
      "missing_permissions",
    );

    answers["api.instagram.com/oauth/access_token"] = {
      status: 400,
      body: { error_type: "OAuthException", code: 400, error_message: "Matching code not found" },
    };
    const url = await open(`code=a&state=${STATE}`);
    expect(url.search).toBe("?result=meta_error&code=400");
  });

  it("never reaches the database or Meta with a malformed state", async () => {
    for (const state of ["", "short", "../x", "A".repeat(64), "a".repeat(65)]) {
      const url = await open(`code=a&state=${encodeURIComponent(state)}`);
      expect(url.searchParams.get("result")).toBe("invalid_state");
    }
    expect(store.consumeState).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it("ignores any redirect target in the request", async () => {
    const evil = "&redirect=https://evil.test&redirect_uri=//evil.test&next=https://evil.test";
    for (const query of [`code=abc&state=${STATE}${evil}`, `error=x&state=${STATE}${evil}`, evil]) {
      const url = await open(query);
      expect(url.origin + url.pathname).toBe("https://dealkhoj.test/admin/instagram");
      expect(url.href).not.toContain("evil");
    }
  });

  it("refuses to switch accounts on a reconnect", async () => {
    store.consumeState.mockResolvedValue({ expectedIgUserId: "17841400000000009" });
    expect((await open(`code=a&state=${STATE}`)).searchParams.get("result")).toBe("wrong_account");
    expect(store.saveConnection).not.toHaveBeenCalled();
    store.consumeState.mockResolvedValue({ expectedIgUserId: IG_ID });
    expect((await open(`code=a&state=${STATE}`)).searchParams.get("result")).toBe("connected");
  });

  it("rejects an account ID that JSON may have rounded", async () => {
    answers["graph.instagram.com/v27.0/me"] = { body: { ...account, user_id: 2 ** 60 } };
    expect((await open(`code=a&state=${STATE}`)).searchParams.get("result")).toBe("error");
  });
});

describe("instagram-test-reply", () => {
  const send = (jwt?: string) => handleTestReply(post({ eventId: EVENT }, jwt), deps);
  const messages = `graph.instagram.com/v27.0/${IG_ID}/messages`;
  const sentCalls = () => calls.filter((c) => c.url.pathname.endsWith("/messages"));
  beforeEach(() => {
    answers[`graph.instagram.com/v27.0/${event.commentId}`] = {
      body: { id: event.commentId, text: "price?", timestamp: "2026-12-17T09:00:00+0000" },
    };
    answers[messages] = { body: { recipient_id: "999", message_id: "mid.1" } };
  });

  it("sends one fixed message without a link and records Meta's IDs", async () => {
    expect((await send()).status).toBe(200);
    const { init, url } = sentCalls()[0]!;
    const body = JSON.parse(init.body as string);
    expect(body.recipient).toEqual({ comment_id: event.commentId });
    expect(body.message.text).not.toMatch(/https?:|www\./);
    expect(url.search).toBe("");
    expect(store.finishReply).toHaveBeenCalledWith("reply", {
      status: "sent",
      recipientId: "999",
      messageId: "mid.1",
    });
  });

  it("sends nothing to a comment Meta doesn't know, or one older than 7 days", async () => {
    const path = `graph.instagram.com/v27.0/${event.commentId}`;
    answers[path] = metaError(100);
    expect((await send()).status).toBe(502);
    answers[path] = { body: { id: event.commentId, timestamp: "2026-12-10T09:59:00+0000" } };
    expect((await send()).status).toBe(409);
    expect(store.claimReply).not.toHaveBeenCalled();
    expect(sentCalls()).toHaveLength(0);
  });

  it("sends nothing to ignored, unsigned or already answered comments, or for others", async () => {
    store.getCommentEvent.mockResolvedValueOnce({ ...event, status: "ignored" });
    expect((await send()).status).toBe(409);
    store.getCommentEvent.mockResolvedValueOnce({ ...event, signatureValid: false });
    expect((await send()).status).toBe(404);
    store.claimReply.mockResolvedValueOnce(null);
    expect((await send()).status).toBe(409);
    expect((await send("viewer")).status).toBe(401);
    expect(sentCalls()).toHaveLength(0);
  });

  it("separates a refusal from an unclear outcome, and never calls either sent", async () => {
    answers[messages] = metaError(10, "Application does not have permission", 403);
    expect((await (await send()).json()).error).toMatch(/access-level problem/);
    for (const unclear of ["timeout", metaError(2, "Try later", 500), { body: {} }] as Answer[]) {
      answers[messages] = unclear;
      expect((await send()).status).toBe(502);
    }
    expect(store.finishReply.mock.calls.map(([, result]) => result.status)).toEqual([
      "failed",
      "unknown",
      "unknown",
      "unknown",
    ]);
  });
});

describe("connection lifecycle", () => {
  const me = "graph.instagram.com/v27.0/me";
  const refreshPath = "graph.instagram.com/refresh_access_token";
  const account = { user_id: IG_ID, username: "renamed", account_type: "Business" };
  const cron = (secret = "cron-secret") =>
    handleRefreshToken(
      new Request("https://fn.test", { method: "POST", headers: { "x-cron-secret": secret } }),
      deps,
    );
  beforeEach(() => {
    answers[me] = { body: account };
    answers[refreshPath] = {
      body: { access_token: "new-token", token_type: "bearer", expires_in: 5_184_000 },
    };
  });

  it("is for the admin only", async () => {
    for (const handle of [handleAccountStatus, handleDisconnect, handleRefreshToken]) {
      expect((await handle(post({}, "viewer"), deps)).status).toBe(401);
      const anonymous = new Request("https://fn.test", { method: "POST", body: "{}" });
      expect((await handle(anonymous, deps)).status).toBe(401);
    }
    expect((await cron("wrong")).status).toBe(401);
    deps.config.cronSecret = null;
    expect((await cron("")).status).toBe(401);
    expect(store.getConnection).not.toHaveBeenCalled();
    expect(store.disconnect).not.toHaveBeenCalled();
  });

  it("records what Meta answered, without returning the token", async () => {
    const check = async () => {
      const text = await (await handleAccountStatus(post({}), deps)).text();
      expect(text).not.toContain(TOKEN);
      return JSON.parse(text).data.health;
    };
    expect(await check()).toBe("ok");
    expect(store.recordHealth).toHaveBeenLastCalledWith(
      "conn",
      expect.objectContaining({
        health: "ok",
        account: expect.objectContaining({ username: "renamed", accountType: "BUSINESS" }),
      }),
    );
    for (const [answer, health] of [
      [metaError(190), "token_invalid"],
      [metaError(10), "permission_denied"],
      [metaError(4), "unreachable"],
      [metaError(2, "Later", 500), "unreachable"],
      ["timeout", "unreachable"],
      [{ body: { ...account, user_id: "1" } }, "token_invalid"],
    ] as [Answer, string][]) {
      answers[me] = answer;
      expect(await check()).toBe(health);
      expect(store.recordHealth.mock.lastCall![1].health).toBe(health);
    }
  });

  it("reports an expired token without calling Meta", async () => {
    store.getConnection.mockResolvedValueOnce({ ...connection, expiresAt: "2026-12-17T09:00:00Z" });
    const body = await (await handleAccountStatus(post({}), deps)).json();
    expect(body.data.health).toBe("token_invalid");
    expect(calls).toHaveLength(0);
  });

  it("remembers a revoked token or refused permission from any action", async () => {
    const path = `graph.instagram.com/v27.0/${IG_ID}/subscribed_apps`;
    answers[path] = metaError(200);
    await handleConnect(post({ action: "subscribe" }), deps);
    expect(store.recordPermissionError).toHaveBeenLastCalledWith("conn", expect.any(String));
    answers[path] = { body: { success: true } };
    await handleConnect(post({ action: "subscribe" }), deps);
    expect(store.recordPermissionError).toHaveBeenLastCalledWith("conn", null);
    answers[path] = metaError(190);
    await handleConnect(post({ action: "subscribe" }), deps);
    expect(store.recordHealth.mock.lastCall![1].health).toBe("token_invalid");
  });

  it("lets the admin refresh a token that is at least 24 hours old", async () => {
    const refresh = () => handleRefreshToken(post({}), deps);
    store.getConnection.mockResolvedValueOnce({
      ...connection,
      refreshedAt: "2026-12-17T00:00:00Z",
    });
    expect((await refresh()).status).toBe(409);
    store.getConnection.mockResolvedValueOnce({ ...connection, expiresAt: "2026-12-01T00:00:00Z" });
    expect((await refresh()).status).toBe(409);
    expect(calls).toHaveLength(0);

    const text = await (await refresh()).text();
    expect(text).not.toContain("new-token");
    expect(store.saveToken).toHaveBeenCalledWith("conn", "new-token", "2027-02-15T10:00:00.000Z");

    store.saveToken.mockResolvedValueOnce(false);
    expect((await refresh()).status).toBe(409);
  });

  it("refreshes daily only when expiry is near, and always checks", async () => {
    expect((await (await cron()).json()).data).toEqual({
      connected: true,
      refreshed: false,
      health: "ok",
    });
    expect(store.saveToken).not.toHaveBeenCalled();

    store.getConnection.mockResolvedValueOnce({ ...connection, expiresAt: "2027-01-10T00:00:00Z" });
    expect((await (await cron()).json()).data.refreshed).toBe(true);

    store.getConnection.mockResolvedValueOnce({ ...connection, expiresAt: "2027-01-10T00:00:00Z" });
    answers[refreshPath] = metaError(190);
    expect((await cron()).status).toBe(502);
    expect(store.recordHealth.mock.lastCall![1].health).toBe("token_invalid");

    store.getConnection.mockResolvedValueOnce(null);
    expect((await (await cron()).json()).data).toEqual({ connected: false });
  });

  it("disconnects without needing Meta", async () => {
    expect((await handleDisconnect(post({}), deps)).status).toBe(200);
    expect(store.disconnect).toHaveBeenCalledOnce();
    expect(calls).toHaveLength(0);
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
