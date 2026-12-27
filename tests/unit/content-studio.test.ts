import { describe, expect, it, vi } from "vitest";

import {
  computeAutoScheduleSlots,
  normalizeDailySlots,
} from "@/lib/studio/scheduler";
import {
  composeReelCaption,
  formatUtcIsoToIstInput,
  parseHashtagsInput,
  parseIstDateTimeToUtcIso,
  saveScheduledReelSchema,
  studioSettingsSchema,
} from "@/lib/validations/studio";
import {
  buildCloudinaryVideoDeliveryUrl,
  destroyCloudinaryVideo,
} from "../../supabase/functions/_shared/cloudinary/video.ts";
import {
  cleanupReelVideos,
  type CleanupCandidate,
  type CleanupDb,
} from "../../supabase/functions/_shared/instagram/cleanup-videos.ts";
import {
  CONTENT_PUBLISH_PERMISSION,
  REQUIRED_PERMISSIONS,
  createMetaClient,
} from "../../supabase/functions/_shared/instagram/meta.ts";
import {
  advanceSingleReel,
  type PublishDb,
  type ScheduledReelRow,
} from "../../supabase/functions/_shared/instagram/publish-reels.ts";
import type { Connection, Deps } from "../../supabase/functions/_shared/instagram/types.ts";

describe("studio validation helpers", () => {
  it("normalizes and deduplicates hashtags", () => {
    expect(parseHashtagsInput("#Deals, deals\n#AmazonFinds  tech_2026!!")).toEqual([
      "Deals",
      "AmazonFinds",
      "tech_2026",
    ]);
  });

  it("composes caption without duplicating hashtags already in text", () => {
    expect(composeReelCaption("Best deal #Deals today", ["deals", "india"])).toBe(
      "Best deal #Deals today\n\n#india",
    );
  });

  it("converts IST datetime-local strings to UTC ISO and back", () => {
    const utc = parseIstDateTimeToUtcIso("2026-12-27T18:30");
    expect(utc).toBe("2026-12-27T13:00:00.000Z");
    expect(formatUtcIsoToIstInput(utc)).toBe("2026-12-27T18:30");
  });

  it("validates Studio settings and enforces min 24h retention", () => {
    expect(
      studioSettingsSchema.safeParse({
        enabled: true,
        dailySlots: "19:00, 10:00, 14:00",
        maxDailyReels: 3,
        retentionHours: 12,
        missedWindowHours: 6,
        maxRetries: 5,
      }).success,
    ).toBe(false);

    const ok = studioSettingsSchema.parse({
      enabled: true,
      dailySlots: "19:00, 10:00, 14:00, 10:00",
      maxDailyReels: 3,
      retentionHours: 24,
      missedWindowHours: 6,
      maxRetries: 5,
    });
    expect(ok.dailySlots).toEqual(["10:00", "14:00", "19:00"]);
  });

  it("auto-schedules drafts into open IST slots without exceeding daily cap", () => {
    expect(normalizeDailySlots(["19:00", "bad", "10:00", "10:00"])).toEqual(["10:00", "19:00"]);
    const assigned = computeAutoScheduleSlots({
      count: 4,
      dailySlots: ["10:00", "14:00", "19:00"],
      maxDailyReels: 2,
      // 2026-12-27 10:00 IST already taken; current time is 2026-12-27 11:00 IST.
      existingScheduledIso: ["2026-12-27T04:30:00.000Z"],
      now: new Date("2026-12-27T05:30:00.000Z"),
    });
    // Day 1 (2026-12-27): 10:00 taken & past, 14:00 free (reaches max 2/day!).
    // Day 2 (2026-12-28): 10:00 & 14:00 free (reaches max 2/day!).
    // Day 3 (2026-12-29): 10:00 free.
    expect(assigned).toEqual([
      "2026-12-27T08:30:00.000Z", // 27 Dec 14:00 IST
      "2026-12-28T04:30:00.000Z", // 28 Dec 10:00 IST
      "2026-12-28T08:30:00.000Z", // 28 Dec 14:00 IST
      "2026-12-29T04:30:00.000Z", // 29 Dec 10:00 IST
    ]);
  });

  it("requires product, link, keywords, and DM template when autoEnableAutomation is true", () => {
    const bad = saveScheduledReelSchema.safeParse({
      title: "Test",
      caption: "Hello",
      hashtags: "deal",
      shareToFeed: true,
      mode: "scheduled",
      scheduledForIst: "2026-12-30T10:00",
      autoEnableAutomation: true,
    });
    expect(bad.success).toBe(false);
    if (!bad.success) {
      const fields = bad.error.issues.map((i) => i.path[0]);
      expect(fields).toEqual(
        expect.arrayContaining(["productId", "affiliateLinkId", "keywords", "privateReplyTemplate"]),
      );
    }
  });
});

describe("cloudinary video helpers", () => {
  it("builds signed authenticated delivery URL without exposing API keys", async () => {
    const url = await buildCloudinaryVideoDeliveryUrl({
      cloudName: "demo",
      apiSecret: "super-secret",
      publicId: "dealkhoj/reels-staging/acc/reel",
      format: "mp4",
      deliveryType: "authenticated",
    });
    expect(url).toMatch(
      /^https:\/\/res\.cloudinary\.com\/demo\/video\/authenticated\/s--[A-Za-z0-9_-]{8}--\/dealkhoj\/reels-staging\/acc\/reel\.mp4$/,
    );
    expect(url).not.toContain("super-secret");
  });

  it("treats Cloudinary ok and not found as successful destroy", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: "not found" }), { status: 200 }));
    const res = await destroyCloudinaryVideo({
      cloudName: "demo",
      apiKey: "key",
      apiSecret: "secret",
      publicId:
        "reels-staging/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222",
      deliveryType: "authenticated",
      fetchImpl: fetchMock,
      nowUnixSeconds: 1700000000,
    });
    expect(res).toEqual({ ok: true, result: "not found" });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.cloudinary.com/v1_1/demo/video/destroy",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("refuses to destroy product images or unrelated Cloudinary assets", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    for (const badId of [
      "products/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222",
      "dealkhoj/products/abc/def",
      "reels-staging/../products/a/b",
      "random-folder/video",
    ]) {
      const res = await destroyCloudinaryVideo({
        cloudName: "demo",
        apiKey: "key",
        apiSecret: "secret",
        publicId: badId,
        deliveryType: "authenticated",
        fetchImpl: fetchMock,
      });
      expect(res.ok).toBe(false);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects combined unique hashtags exceeding Meta limit of 30", () => {
    const captionTags = Array.from({ length: 20 }, (_, i) => `#cap${i}`).join(" ");
    const extraTags = Array.from({ length: 12 }, (_, i) => `extra${i}`).join(" ");
    const res = saveScheduledReelSchema.safeParse({
      title: "Tags test",
      caption: captionTags,
      hashtags: extraTags,
      shareToFeed: true,
      mode: "draft",
      autoEnableAutomation: false,
    });
    expect(res.success).toBe(false);
  });
});

describe("publish state machine", () => {
  const baseReel = (over: Partial<ScheduledReelRow> = {}): ScheduledReelRow => ({
    id: "00000000-0000-4000-8000-000000000001",
    instagram_account_id: "00000000-0000-4000-8000-000000000002",
    caption: "Deal alert",
    hashtags: ["deals"],
    share_to_feed: true,
    thumb_offset_ms: null,
    cloudinary_public_id: "reels-staging/a/b",
    cloudinary_format: "mp4",
    cloudinary_delivery_type: "authenticated",
    cloudinary_deleted_at: null,
    status: "scheduled",
    scheduled_for: "2026-12-27T10:00:00.000Z",
    attempts: 1,
    max_attempts: 5,
    ig_container_id: null,
    publish_started_at: null,
    ig_media_id: null,
    updated_at: "2026-12-27T10:00:00.000Z",
    created_at: "2026-12-27T09:00:00.000Z",
    ...over,
  });

  const connection: Connection = {
    accountId: "00000000-0000-4000-8000-000000000002",
    connectionId: "conn-1",
    igUserId: "17841400000000001",
    username: "dealkhoj",
    accessToken: "mock-token-value-1234567890",
    permissions: [...REQUIRED_PERMISSIONS, CONTENT_PUBLISH_PERMISSION],
    expiresAt: null,
    refreshedAt: null,
    health: "ok",
  };

  function makePublishDb() {
    const patches: Record<string, unknown>[] = [];
    const logs: string[] = [];
    const recorded: unknown[] = [];
    const db: PublishDb = {
      claimDueReels: vi.fn(async () => []),
      getReelById: vi.fn(async () => null),
      updateReel: vi.fn(async (_id, patch) => {
        patches.push(patch);
      }),
      beginPublish: vi.fn(async () => true),
      recordPublished: vi.fn(async (input) => {
        recorded.push(input);
        return {
          published_reel_id: "reel-uuid",
          automation_id: "auto-uuid",
          automation_activation_status: "active",
          publication_verified_at: input.verified ? "2026-12-27T10:01:00.000Z" : null,
        };
      }),
      log: vi.fn(async (_id, step) => {
        logs.push(step);
      }),
    };
    return { db, patches, logs, recorded };
  }

  function makeDeps(fetchImpl: typeof fetch): Deps {
    return {
      store: {
        recordHealth: vi.fn(async () => undefined),
        recordPermissionError: vi.fn(async () => undefined),
      } as unknown as Deps["store"],
      meta: createMetaClient({
        appId: "123",
        appSecret: "sec",
        version: "v27.0",
        fetch: fetchImpl,
      }),
      config: {
        webhookSecrets: [],
        verifyToken: "v",
        siteUrl: "https://dealkhoj.test",
        cronSecret: "cron-secret-value-at-least-32-chars",
        redirectUri: "https://dealkhoj.test/cb",
        systemUser: { igAccountId: null, accessToken: null },
      },
      now: () => new Date("2026-12-27T10:01:00.000Z"),
      background: () => undefined,
    };
  }

  const cld = { cloudName: "demo", apiKey: "key", apiSecret: "secret" };

  it("creates a REELS container on step 1 without blocking", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ id: "179000000001" }), { status: 200 }),
    );
    const { db, patches, logs } = makePublishDb();
    const outcome = await advanceSingleReel(makeDeps(fetchMock), connection, db, cld, baseReel());
    expect(outcome).toBe("processing");
    expect(patches.at(-1)).toMatchObject({ status: "processing", ig_container_id: "179000000001" });
    expect(logs).toContain("container_created");
  });

  it("publishes when container is FINISHED and quota allows", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      // container status
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "179000000001", status_code: "FINISHED" }), { status: 200 }),
      )
      // publishing limit
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ data: [{ quota_usage: 2, config: { quota_total: 100, quota_duration: 86400 } }] }),
          { status: 200 },
        ),
      )
      // media_publish
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "180000000099" }), { status: 200 }),
      )
      // media details
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "180000000099",
            permalink: "https://www.instagram.com/reel/ABC/",
            timestamp: "2026-12-27T10:01:00+0000",
            caption: "Deal alert\n\n#deals",
          }),
          { status: 200 },
        ),
      );
    const { db, recorded } = makePublishDb();
    const outcome = await advanceSingleReel(
      makeDeps(fetchMock),
      connection,
      db,
      cld,
      baseReel({ status: "processing", ig_container_id: "179000000001" }),
    );
    expect(outcome).toBe("published");
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      igMediaId: "180000000099",
      permalink: "https://www.instagram.com/reel/ABC/",
    });
  });

  it("marks reel unknown instead of retrying on unclear media_publish error", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "179000000001", status_code: "FINISHED" }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ data: [{ quota_usage: 0, config: { quota_total: 100 } }] }),
          { status: 200 },
        ),
      )
      .mockRejectedValueOnce(new Error("timeout"));
    const { db, patches } = makePublishDb();
    const outcome = await advanceSingleReel(
      makeDeps(fetchMock),
      connection,
      db,
      cld,
      baseReel({ status: "processing", ig_container_id: "179000000001" }),
    );
    expect(outcome).toBe("unknown");
    expect(patches.at(-1)).toMatchObject({ status: "unknown", error_code: "publish_unclear" });
  });

  it("never calls media_publish twice when publish_started_at is already set", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "179000000001", status_code: "FINISHED" }), { status: 200 }),
      )
      // Reconciliation check returns no matching media yet.
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [] }), { status: 200 }),
      );
    const { db, patches } = makePublishDb();
    const outcome = await advanceSingleReel(
      makeDeps(fetchMock),
      connection,
      db,
      cld,
      baseReel({
        status: "unknown",
        ig_container_id: "179000000001",
        publish_started_at: "2026-12-27T10:00:30.000Z",
      }),
    );
    expect(outcome).toBe("unknown");
    expect(db.beginPublish).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2); // status check + read-only reconciliation only!
    expect(patches.at(-1)).toMatchObject({
      status: "unknown",
      error_code: "publish_already_attempted",
    });
  });

  it("auto-reconciles an unknown reel when matching published media is found on Instagram", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "179000000001", status_code: "PUBLISHED" }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [
              {
                id: "18080768714589880",
                media_type: "VIDEO",
                media_product_type: "REELS",
                permalink: "https://www.instagram.com/reel/DhcjHpMNtKK/",
                timestamp: "2026-12-27T10:00:50+0000",
                caption: "Deal alert\n\n#deals",
              },
            ],
          }),
          { status: 200 },
        ),
      );
    const { db, recorded } = makePublishDb();
    const outcome = await advanceSingleReel(
      makeDeps(fetchMock),
      connection,
      db,
      cld,
      baseReel({
        status: "unknown",
        ig_container_id: "179000000001",
        publish_started_at: "2026-12-27T10:00:30.000Z",
      }),
    );
    expect(outcome).toBe("published");
    expect(db.beginPublish).not.toHaveBeenCalled();
    expect(recorded[0]).toMatchObject({
      igMediaId: "18080768714589880",
      permalink: "https://www.instagram.com/reel/DhcjHpMNtKK/",
      verified: true,
    });
  });
});

describe("cloudinary 24h cleanup defense-in-depth", () => {
  const validId = (n: string) =>
    `reels-staging/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-22222222222${n}`;

  it("strictly refuses unverified, non-published, product, cancelled, uploading, or <24h videos", async () => {
    const candidates: CleanupCandidate[] = [
      {
        id: "too-soon",
        cloudinary_public_id: validId("1"),
        cloudinary_delivery_type: "authenticated",
        cloudinary_format: "mp4",
        status: "published",
        ig_media_id: "180001",
        published_at: "2026-12-25T00:00:00.000Z", // old external timestamp...
        publication_verified_at: "2026-12-27T00:00:00.000Z", // ...but verified only 12h ago!
      },
      {
        id: "unverified",
        cloudinary_public_id: validId("2"),
        cloudinary_delivery_type: "authenticated",
        cloudinary_format: "mp4",
        status: "published",
        ig_media_id: "180002",
        published_at: "2026-12-20T00:00:00.000Z",
        publication_verified_at: null,
      },
      {
        id: "product-asset",
        cloudinary_public_id:
          "products/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222223",
        cloudinary_delivery_type: "authenticated",
        cloudinary_format: "mp4",
        status: "published",
        ig_media_id: "180003",
        published_at: "2026-12-20T00:00:00.000Z",
        publication_verified_at: "2026-12-20T00:00:00.000Z",
      },
      {
        id: "cancelled-row",
        cloudinary_public_id: validId("4"),
        cloudinary_delivery_type: "authenticated",
        cloudinary_format: "mp4",
        status: "cancelled",
        ig_media_id: null,
        published_at: null,
        publication_verified_at: null,
      },
      {
        id: "abandoned-row",
        cloudinary_public_id: validId("5"),
        cloudinary_delivery_type: "authenticated",
        cloudinary_format: "mp4",
        status: "uploading",
        ig_media_id: null,
        published_at: null,
        publication_verified_at: null,
      },
      {
        id: "ready-now",
        cloudinary_public_id: validId("6"),
        cloudinary_delivery_type: "authenticated",
        cloudinary_format: "mp4",
        status: "published",
        ig_media_id: "180006",
        published_at: "2026-12-25T10:00:00.000Z",
        publication_verified_at: "2026-12-25T10:00:00.000Z", // verified > 24h ago
      },
    ];
    const results: [string, boolean][] = [];
    const cleanupDb: CleanupDb = {
      listCandidates: async () => candidates,
      recordResult: async (id, deleted) => {
        results.push([id, deleted]);
      },
    };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: "ok" }), { status: 200 }));

    const stats = await cleanupReelVideos(
      new Date("2026-12-27T12:00:00.000Z"),
      cleanupDb,
      { cloudName: "demo", apiKey: "k", apiSecret: "s" },
      fetchMock,
      24,
    );
    expect(stats).toEqual({ checked: 6, deleted: 1, skipped: 5, failed: 0 });
    expect(results).toEqual([["ready-now", true]]);
  });
});
