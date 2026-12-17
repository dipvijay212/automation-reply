import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createMetaClient,
  type MediaItem,
} from "../../supabase/functions/_shared/instagram/meta.ts";
import { handleSyncMedia } from "../../supabase/functions/_shared/instagram/sync-media.ts";
import type {
  Connection,
  Deps,
  MediaSyncResult,
  Store,
} from "../../supabase/functions/_shared/instagram/types.ts";

/** The sync with a fake Meta and database. Proves nothing about Meta itself. */
const TOKEN = "IGAA-secret-token-value";
const IG_ID = "17841400000000001";
const connection: Connection = {
  accountId: "acc",
  connectionId: "conn",
  igUserId: IG_ID,
  username: "dealkhoj",
  accessToken: TOKEN,
  permissions: [
    "instagram_business_basic",
    "instagram_business_manage_comments",
    "instagram_business_manage_messages",
  ],
  expiresAt: "2027-02-01T00:00:00Z",
  refreshedAt: "2026-12-10T00:00:00Z",
  health: "ok",
};

type Reply = { status?: number; body: unknown; headers?: Record<string, string> };
let replies: Reply[];
let urls: URL[];
let pages: MediaItem[][];
let result: MediaSyncResult | undefined;
let now: Date;
let background: Promise<unknown>[];
let deps: Deps;
let store: Record<string, ReturnType<typeof vi.fn>>;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  replies = [];
  urls = [];
  pages = [];
  result = undefined;
  background = [];
  now = new Date("2026-12-17T10:00:00Z");
  store = {
    getAdminId: vi.fn(async (jwt) => (jwt === "admin-jwt" ? "admin" : null)),
    getConnection: vi.fn(async () => connection),
    recordHealth: vi.fn(async () => undefined),
    recordPermissionError: vi.fn(async () => undefined),
    beginMediaSync: vi.fn(async () => ({ runId: "run", blocked: null, retryAt: null })),
    saveMedia: vi.fn(async (_account, _run, items: MediaItem[]) => {
      pages.push(items);
      return true;
    }),
    finishMediaSync: vi.fn(async (_run, r: MediaSyncResult) => void (result = r)),
  };
  deps = {
    store: store as unknown as Store,
    meta: createMetaClient({
      appId: "ig-app",
      appSecret: "ig-secret",
      version: "v27.0",
      fetch: (async (input: string) => {
        urls.push(new URL(input));
        const reply = replies.shift();
        if (!reply) throw new Error(`no answer: ${input}`);
        return Response.json(reply.body, { status: reply.status ?? 200, headers: reply.headers });
      }) as typeof fetch,
    }),
    config: {} as Deps["config"],
    now: () => now,
    background: (work) => void background.push(work),
  };
});

const media = (id: string, extra: object = {}) => ({
  id,
  caption: `Caption ${id}`,
  media_type: "VIDEO",
  media_product_type: "REELS",
  permalink: `https://www.instagram.com/reel/${id}/`,
  timestamp: "2026-12-16T00:00:00+0000",
  ...extra,
});
const page = (data: unknown[], after?: string, headers?: Record<string, string>): Reply => ({
  body: {
    data,
    ...(after
      ? { paging: { cursors: { after }, next: "https://evil.test/steal?after=other" } }
      : { paging: { cursors: { after: "end" } } }),
  },
  headers,
});
const metaError = (code: number, message = "Nope", headers?: Record<string, string>): Reply => ({
  status: 400,
  body: { error: { message, type: "OAuthException", code } },
  headers,
});
const usage = (values: object) => ({
  "x-business-use-case-usage": JSON.stringify({ [IG_ID]: [{ type: "instagram", ...values }] }),
});
const start = async (jwt = "admin-jwt") => {
  const response = await handleSyncMedia(
    new Request("https://fn.test", {
      method: "POST",
      headers: { Authorization: `Bearer ${jwt}` },
      body: "{}",
    }),
    deps,
  );
  await Promise.all(background);
  return response;
};

describe("starting", () => {
  it("is for the admin only", async () => {
    expect((await start("viewer")).status).toBe(401);
    expect(store.beginMediaSync).not.toHaveBeenCalled();
    expect(urls).toHaveLength(0);
  });

  it("doesn't call Meta while blocked or without a usable connection", async () => {
    for (const [blocked, status] of [
      ["running", 409],
      ["recent", 409],
      ["rate_limited", 429],
    ] as const) {
      store.beginMediaSync!.mockResolvedValueOnce({ runId: null, blocked, retryAt: null });
      expect((await start()).status).toBe(status);
    }
    store.getConnection!.mockResolvedValueOnce(null);
    expect((await start()).status).toBe(409);
    expect(urls).toHaveLength(0);
  });
});

describe("paging", () => {
  it("reads every page, including after an empty one, only from graph.instagram.com", async () => {
    replies = [page([media("1"), media("2")], "c1"), page([], "c2"), page([media("3")])];
    expect((await start()).status).toBe(200);
    expect(pages.flat().map((m) => m.ig_media_id)).toEqual(["1", "2", "3"]);
    expect(urls.map((u) => u.origin + u.pathname)).toEqual(
      Array(3).fill(`https://graph.instagram.com/v27.0/${IG_ID}/media`),
    );
    expect(urls.map((u) => u.searchParams.get("after"))).toEqual([null, "c1", "c2"]);
    expect(result).toMatchObject({ status: "completed", markMissing: true, coversFrom: null });
  });

  it("stops when Meta repeats a page", async () => {
    replies = [page([media("1")], "c1"), page([media("1")], "c1"), page([media("1")], "c1")];
    await start();
    expect(urls).toHaveLength(2);
    expect(result).toMatchObject({ status: "partial", markMissing: false });
  });

  it("limits missing posts to the period Meta covers at its 10,000 post limit", async () => {
    const many = Array.from({ length: 10_000 }, (_, i) =>
      media(String(i + 1), { timestamp: i === 9_999 ? "2020-01-01T00:00:00+0000" : undefined }),
    );
    replies = [page(many)];
    await start();
    expect(result).toMatchObject({ markMissing: true, coversFrom: "2020-01-01T00:00:00.000Z" });
  });

  it("marks nothing missing when a post couldn't be read", async () => {
    replies = [page([media("1"), media("2", { media_type: "SOMETHING_NEW" })])];
    await start();
    expect(pages.flat()).toHaveLength(1);
    expect(result).toMatchObject({ status: "completed", markMissing: false });
  });
});

describe("fields", () => {
  it("drops unsafe links and leaves out what Meta withholds", async () => {
    replies = [
      page([
        media("1", {
          permalink: "https://evil.test/reel/1/",
          thumbnail_url: "javascript:alert(1)",
          media_url: undefined,
        }),
      ]),
    ];
    await start();
    expect(pages[0]![0]).toMatchObject({ permalink: null, thumbnail_url: null, media_url: null });
  });

  it("goes on without caption and product type when Meta refuses them", async () => {
    const bare = media("1", { caption: undefined, media_product_type: undefined });
    replies = [metaError(100), page([bare], "c1"), page([])];
    await start();
    expect(urls[0]!.searchParams.get("fields")).toContain("caption");
    for (const url of urls.slice(1)) {
      expect(url.searchParams.get("fields")).not.toMatch(/caption|media_product_type/);
    }
    expect(store.saveMedia!.mock.calls[0]![3]).toBe(false);
    // Still recognised as a reel, from its permalink.
    expect(pages[0]![0]).toMatchObject({ caption: null, media_product_type: "REELS" });
    expect(result).toMatchObject({ status: "completed", captionsAvailable: false });
  });
});

describe("limits and failures", () => {
  it("stops before the rate limit is used up", async () => {
    replies = [page([media("1")], "c1", usage({ call_count: 12, total_time: 85 }))];
    await start();
    expect(urls).toHaveLength(1);
    expect(result).toMatchObject({
      status: "partial",
      markMissing: false,
      retryAt: "2026-12-17T10:15:00.000Z",
    });
  });

  it("waits as long as Meta says once limited", async () => {
    for (const code of [4, 17, 32, 613, 80002]) {
      replies = [metaError(code, "Limit", usage({ estimated_time_to_regain_access: 25 }))];
      await start();
      expect(result).toMatchObject({ status: "failed", retryAt: "2026-12-17T10:25:00.000Z" });
    }
    replies = [metaError(80002)];
    await start();
    expect(result!.retryAt).toBe("2026-12-17T11:00:00.000Z");
  });

  it("keeps earlier pages and marks nothing missing when a later one fails", async () => {
    replies = [page([media("1")], "c1"), metaError(1, `Broken ${TOKEN}`)];
    await start();
    expect(pages.flat()).toHaveLength(1);
    expect(result).toMatchObject({ status: "partial", markMissing: false, retryAt: null });
    expect(result!.error).not.toContain(TOKEN);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(TOKEN);
  });

  it("records an invalid token on the account", async () => {
    replies = [metaError(190, "Session expired")];
    await start();
    expect(result!.status).toBe("failed");
    expect(store.recordHealth).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ health: "token_invalid" }),
    );
  });

  it("stops when the run was replaced, and when it takes too long", async () => {
    store.saveMedia!.mockResolvedValueOnce(false);
    replies = [page([media("1")], "c1")];
    await start();
    expect(urls).toHaveLength(1);
    expect(result!.status).toBe("failed");

    store.saveMedia!.mockImplementationOnce(async () => {
      now = new Date(now.getTime() + 101_000);
      return true;
    });
    replies = [page([media("1")], "c1")];
    await start();
    expect(result).toMatchObject({ status: "partial", markMissing: false });
  });
});
