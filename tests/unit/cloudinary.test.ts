import { createHash } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createCloudinaryDownloadUrl,
  createCloudinarySignedDeliveryUrl,
  createCloudinaryUploadTicket,
  isCloudinaryConfigured,
  signCloudinaryParams,
  toCloudinaryAsset,
} from "@/lib/cloudinary/server";

const PRODUCT = "6f1c1f0e-9a51-4f7b-8b3a-1e2d3c4b5a69";
const IMAGE = "0b8e2c1d-4f3a-4b5c-9d6e-7f8091a2b3c4";
const PATH = `products/${PRODUCT}/${IMAGE}.webp`;

describe("cloudinary server helper", () => {
  beforeEach(() => {
    vi.stubEnv("CLOUDINARY_CLOUD_NAME", "demo-cloud");
    vi.stubEnv("CLOUDINARY_API_KEY", "123456");
    vi.stubEnv("CLOUDINARY_API_SECRET", "super-secret");
    vi.stubEnv("CLOUDINARY_FOLDER", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("detects missing credentials", () => {
    expect(isCloudinaryConfigured()).toBe(true);
    vi.stubEnv("CLOUDINARY_API_SECRET", "");
    expect(isCloudinaryConfigured()).toBe(false);
    expect(createCloudinaryUploadTicket(PATH)).toBeNull();
    expect(createCloudinarySignedDeliveryUrl(PATH)).toBeNull();
    expect(createCloudinaryDownloadUrl(PATH)).toBeNull();
  });

  it("maps storage_path to Cloudinary public_id and format", () => {
    expect(toCloudinaryAsset(PATH)).toEqual({
      publicId: `products/${PRODUCT}/${IMAGE}`,
      format: "webp",
    });
    expect(toCloudinaryAsset(PATH, "/dealkhoj/")).toEqual({
      publicId: `dealkhoj/products/${PRODUCT}/${IMAGE}`,
      format: "webp",
    });
    expect(() => toCloudinaryAsset("bad/path.svg")).toThrow(/Invalid product image path/);
  });

  it("signs sorted params with SHA-1 hex", () => {
    const expected = createHash("sha1")
      .update("overwrite=false&public_id=a/b&timestamp=1700000000super-secret")
      .digest("hex");
    expect(
      signCloudinaryParams(
        { timestamp: 1700000000, public_id: "a/b", overwrite: "false", ignored: undefined },
        "super-secret",
      ),
    ).toBe(expected);
  });

  it("creates signed upload tickets for authenticated assets", () => {
    const ticket = createCloudinaryUploadTicket(PATH, { timestamp: 1700000000 });
    expect(ticket).not.toBeNull();
    expect(ticket!.uploadUrl).toBe("https://api.cloudinary.com/v1_1/demo-cloud/image/upload");
    expect(ticket!.fields).toMatchObject({
      api_key: "123456",
      timestamp: "1700000000",
      public_id: `products/${PRODUCT}/${IMAGE}`,
      type: "authenticated",
      overwrite: "false",
      allowed_formats: "jpg,png,webp",
    });
    expect(ticket!.fields.signature).toBe(
      signCloudinaryParams(
        {
          allowed_formats: "jpg,png,webp",
          overwrite: "false",
          public_id: `products/${PRODUCT}/${IMAGE}`,
          timestamp: "1700000000",
          type: "authenticated",
        },
        "super-secret",
      ),
    );
  });

  it("creates signed delivery URLs without exposing API key or secret", () => {
    const url = createCloudinarySignedDeliveryUrl(PATH)!;
    expect(url).toMatch(
      new RegExp(
        `^https://res\\.cloudinary\\.com/demo-cloud/image/authenticated/s--[A-Za-z0-9_-]{8}--/products/${PRODUCT}/${IMAGE}\\.webp$`,
      ),
    );
    expect(url).not.toContain("123456");
    expect(url).not.toContain("super-secret");
  });

  it("creates signed REST download URLs with expiry", () => {
    const raw = createCloudinaryDownloadUrl(PATH, 600)!;
    const url = new URL(raw);
    expect(url.origin + url.pathname).toBe(
      "https://api.cloudinary.com/v1_1/demo-cloud/image/download",
    );
    expect(url.searchParams.get("public_id")).toBe(`products/${PRODUCT}/${IMAGE}`);
    expect(url.searchParams.get("format")).toBe("webp");
    expect(url.searchParams.get("type")).toBe("authenticated");
    expect(url.searchParams.get("api_key")).toBe("123456");
    expect(
      Number(url.searchParams.get("expires_at")) - Number(url.searchParams.get("timestamp")),
    ).toBe(600);
    expect(url.searchParams.get("signature")).toMatch(/^[0-9a-f]{40}$/);
  });
});
