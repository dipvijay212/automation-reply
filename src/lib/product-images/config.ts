/**
 * Product image rules shared by the browser, Server Actions and route
 * handlers. The database enforces the same rules (see the product_images
 * migration); keep both in sync.
 */

export { PRODUCT_IMAGES_BUCKET } from "@/lib/constants/domain";

export const PRODUCT_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type ProductImageType = (typeof PRODUCT_IMAGE_TYPES)[number];

export const PRODUCT_IMAGE_EXTENSIONS: Record<ProductImageType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/** For `<input accept>`. */
export const PRODUCT_IMAGE_ACCEPT = "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp";

const MB = 1024 * 1024;

/**
 * Hard cap set on the `product-images` bucket (`file_size_limit`). Supabase
 * rejects anything larger whatever the app says. To raise it, change the
 * bucket in a new migration as well as the setting below.
 */
export const PRODUCT_IMAGE_BUCKET_LIMIT_BYTES = 5 * MB;

const DEFAULT_MAX_MB = 5;

/**
 * Configurable upload limit, `NEXT_PUBLIC_PRODUCT_IMAGE_MAX_MB` (default 5).
 * Public because the browser checks it before uploading; the server checks it
 * again. Clamped to the bucket's hard cap.
 */
export function getProductImageMaxBytes(): number {
  const raw = Number(process.env.NEXT_PUBLIC_PRODUCT_IMAGE_MAX_MB);
  const mb = Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_MAX_MB;
  return Math.min(Math.floor(mb * MB), PRODUCT_IMAGE_BUCKET_LIMIT_BYTES);
}

/** Largest accepted width or height, and total pixels (guards against decompression bombs). */
export const PRODUCT_IMAGE_MAX_DIMENSION = 8000;
export const PRODUCT_IMAGE_MAX_PIXELS = 40_000_000;
export const PRODUCT_IMAGE_MIN_DIMENSION = 50;

/** Browser-side compression: longest edge and WebP quality. */
export const COMPRESSION_MAX_EDGE = 2000;
export const COMPRESSION_QUALITY = 0.85;
/** Files at or below this size and edge length are uploaded as they are. */
export const COMPRESSION_SKIP_BELOW_BYTES = 300 * 1024;

/** Where published images are served (see app/media/product-images). */
export const PRODUCT_IMAGE_MEDIA_PREFIX = "/media/product-images";

/** Object names are always `products/<product uuid>/<image uuid>.<ext>`. */
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
export const PRODUCT_IMAGE_PATH_PATTERN = new RegExp(`^products/${UUID}/${UUID}\\.(jpg|png|webp)$`);

export function isProductImagePath(path: string): boolean {
  return PRODUCT_IMAGE_PATH_PATTERN.test(path);
}

/** Public URL for a published image's storage path. */
export function productImageUrl(path: string): string {
  return `${PRODUCT_IMAGE_MEDIA_PREFIX}/${path}`;
}

export function isProductImageType(value: string): value is ProductImageType {
  return (PRODUCT_IMAGE_TYPES as readonly string[]).includes(value);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < MB) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / MB).toFixed(1).replace(/\.0$/, "")} MB`;
}
