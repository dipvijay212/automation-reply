import { describe, expect, it } from "vitest";

import { mediaKind, mediaListHref, mediaPreviewUrl, syncState } from "@/lib/instagram/media";
import { mediaListParamsSchema } from "@/lib/validations/instagram-media";

describe("reel list parameters", () => {
  it("ignores invalid values", () => {
    const parsed = mediaListParamsSchema.parse({
      q: ["  earbuds ", "x"],
      type: "constructor",
      product: "not-an-id",
      automation: "",
      sort: "nope",
      page: "-1",
    });
    expect(parsed).toMatchObject({ q: "earbuds", sort: "published_desc", page: 1 });
    expect(mediaListHref(parsed)).toBe("/admin/reels?q=earbuds");
  });

  it("round-trips through the URL", () => {
    const input = {
      type: "reel",
      product: "none",
      automation: "none",
      sort: "synced_desc",
      page: "3",
    };
    const href = mediaListHref(mediaListParamsSchema.parse(input));
    expect(Object.fromEntries(new URL(href, "https://x.test").searchParams)).toEqual(input);
  });
});

it("names the type and picks a preview", () => {
  const media = { media_product_type: null, thumbnail_url: null, media_url: "https://cdn.test/m" };
  expect(mediaKind({ media_type: "VIDEO", media_product_type: "REELS" })).toBe("reel");
  expect(mediaKind({ media_type: "VIDEO", media_product_type: null })).toBe("video");
  expect(mediaKind({ media_type: "CAROUSEL_ALBUM", media_product_type: "FEED" })).toBe("carousel");
  // A video file isn't a preview image.
  expect(mediaPreviewUrl({ ...media, media_type: "VIDEO" })).toBeNull();
  expect(mediaPreviewUrl({ ...media, media_type: "IMAGE" })).toBe("https://cdn.test/m");
  expect(mediaPreviewUrl({ ...media, media_type: "CAROUSEL_ALBUM" })).toBe("https://cdn.test/m");
});

it("treats a run without a result after 5 minutes as failed", () => {
  const now = new Date("2026-12-17T10:00:00Z");
  const at = (started_at: string, status = "running") => syncState({ status, started_at }, now);
  expect(syncState(null, now)).toBe("never");
  expect(at("2026-12-17T09:56:00Z")).toBe("running");
  expect(at("2026-12-17T09:55:00Z")).toBe("failed");
  expect(at("2026-12-17T09:00:00Z", "partial")).toBe("partial");
});
