import { afterEach, describe, expect, it, vi } from "vitest";

import {
  getProductImageMaxBytes,
  isProductImagePath,
  productImageUrl,
} from "@/lib/product-images/config";
import { detectImageType, readImageInfo } from "@/lib/product-images/file-signature";
import { createProductImageUploadSchema } from "@/lib/validations/product-images";

import { gif, jpeg, png, webpVp8, webpVp8l, webpVp8x } from "../support/image-bytes";

const PRODUCT = "6f1c1f0e-9a51-4f7b-8b3a-1e2d3c4b5a69";
const IMAGE = "0b8e2c1d-4f3a-4b5c-9d6e-7f8091a2b3c4";

describe("readImageInfo (real type from the bytes)", () => {
  it.each([
    ["PNG", png(1200, 800), "image/png"],
    ["JPEG", jpeg(1200, 800), "image/jpeg"],
    ["WebP (VP8X)", webpVp8x(1200, 800), "image/webp"],
    ["WebP (VP8L)", webpVp8l(1200, 800), "image/webp"],
    ["WebP (VP8)", webpVp8(1200, 800), "image/webp"],
  ])("reads %s type and dimensions", (_name, bytes, type) => {
    expect(readImageInfo(bytes)).toEqual({ type, width: 1200, height: 800 });
  });

  it("rejects other formats and text renamed to .png", () => {
    expect(detectImageType(gif())).toBeNull();
    expect(
      readImageInfo(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>")),
    ).toBeNull();
    expect(readImageInfo(new Uint8Array())).toBeNull();
  });

  it("rejects a truncated header", () => {
    expect(readImageInfo(png(10, 10).subarray(0, 16))).toBeNull();
    expect(readImageInfo(jpeg(10, 10).subarray(0, 12))).toBeNull();
  });
});

describe("configurable size limit", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("defaults to 5 MB", () => {
    vi.stubEnv("NEXT_PUBLIC_PRODUCT_IMAGE_MAX_MB", "");
    expect(getProductImageMaxBytes()).toBe(5 * 1024 * 1024);
  });

  it("can be lowered", () => {
    vi.stubEnv("NEXT_PUBLIC_PRODUCT_IMAGE_MAX_MB", "2.5");
    expect(getProductImageMaxBytes()).toBe(2.5 * 1024 * 1024);
  });

  it("can't exceed the bucket's hard cap", () => {
    vi.stubEnv("NEXT_PUBLIC_PRODUCT_IMAGE_MAX_MB", "50");
    expect(getProductImageMaxBytes()).toBe(5 * 1024 * 1024);
  });

  it("ignores nonsense", () => {
    vi.stubEnv("NEXT_PUBLIC_PRODUCT_IMAGE_MAX_MB", "-3");
    expect(getProductImageMaxBytes()).toBe(5 * 1024 * 1024);
  });
});

describe("storage paths", () => {
  it("accepts only products/<uuid>/<uuid>.<jpg|png|webp>", () => {
    expect(isProductImagePath(`products/${PRODUCT}/${IMAGE}.webp`)).toBe(true);
    expect(isProductImagePath(`products/${PRODUCT}/${IMAGE}.svg`)).toBe(false);
    expect(isProductImagePath(`products/${PRODUCT}/../${IMAGE}.png`)).toBe(false);
    expect(isProductImagePath(`other/${PRODUCT}/${IMAGE}.png`)).toBe(false);
  });

  it("maps to the media route", () => {
    expect(productImageUrl(`products/${PRODUCT}/${IMAGE}.png`)).toBe(
      `/media/product-images/products/${PRODUCT}/${IMAGE}.png`,
    );
  });
});

describe("upload request validation", () => {
  const valid = {
    productId: PRODUCT,
    mimeType: "image/webp",
    sizeBytes: 1024,
    rightsConfirmed: true,
  };

  it("accepts a valid request", () => {
    expect(createProductImageUploadSchema.safeParse(valid).success).toBe(true);
  });

  it.each([
    ["an unsupported type", { mimeType: "image/gif" }, /JPG, PNG or WebP/],
    ["a file over the limit", { sizeBytes: 5 * 1024 * 1024 + 1 }, /at most 5 MB/],
    ["an empty file", { sizeBytes: 0 }, /empty/],
    ["no rights confirmation", { rightsConfirmed: false }, /own this image/],
  ])("rejects %s", (_name, override, message) => {
    const result = createProductImageUploadSchema.safeParse({ ...valid, ...override });
    expect(result.success).toBe(false);
    expect(result.error!.issues[0]!.message).toMatch(message);
  });
});
