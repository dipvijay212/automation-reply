import "server-only";

import { createHash } from "node:crypto";

import { isProductImagePath } from "@/lib/product-images/config";

/**
 * Zero-dependency server client for Cloudinary's signed REST APIs.
 *
 * Product images are stored with delivery type `authenticated` so unsigned
 * CDN URLs (original or transformed) cannot be read directly:
 *   - Browser uploads straight to Cloudinary using a short-lived signed ticket.
 *   - Server downloads bytes via signed `image/download` to verify type/size.
 *   - Admin previews use signed `res.cloudinary.com/.../authenticated/s--...--/`
 *     URLs (never exposing API key/secret).
 *   - Public visitors go through `/media/product-images/<path>`, which checks
 *     whether the product is published before streaming from Cloudinary.
 */

export const CLOUDINARY_DELIVERY_TYPE = "authenticated";
export const CLOUDINARY_ALLOWED_FORMATS = "jpg,png,webp";

export type CloudinaryConfig = {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  folder: string;
};

export type CloudinaryUploadTicket = {
  uploadUrl: string;
  fields: {
    api_key: string;
    timestamp: string;
    signature: string;
    public_id: string;
    type: typeof CLOUDINARY_DELIVERY_TYPE;
    overwrite: "false";
    allowed_formats: string;
  };
};

export type CloudinaryDownloadResult =
  | { ok: true; bytes: Uint8Array; contentType: string | null }
  | { ok: false; status: number };

const cleanEnv = (value: string | undefined): string => value?.trim() ?? "";

/** Reads Cloudinary env vars without failing if unrelated server env vars are missing. */
export function getCloudinaryConfig(): CloudinaryConfig | null {
  const cloudName = cleanEnv(process.env.CLOUDINARY_CLOUD_NAME);
  const apiKey = cleanEnv(process.env.CLOUDINARY_API_KEY);
  const apiSecret = cleanEnv(process.env.CLOUDINARY_API_SECRET);
  if (!cloudName || !apiKey || !apiSecret) return null;

  const folder = cleanEnv(process.env.CLOUDINARY_FOLDER).replace(/^\/+|\/+$/g, "");
  return { cloudName, apiKey, apiSecret, folder };
}

export function isCloudinaryConfigured(): boolean {
  return getCloudinaryConfig() !== null;
}

/**
 * Splits a validated `storage_path` (`products/<uuid>/<uuid>.<ext>`) into the
 * Cloudinary `public_id` (without extension, optionally prefixed by
 * `CLOUDINARY_FOLDER`) and file format (`jpg | png | webp`).
 */
export function toCloudinaryAsset(
  storagePath: string,
  folder = "",
): { publicId: string; format: string } {
  if (!isProductImagePath(storagePath)) {
    throw new Error(`Invalid product image path: ${storagePath}`);
  }
  const dot = storagePath.lastIndexOf(".");
  const baseId = storagePath.slice(0, dot);
  const format = storagePath.slice(dot + 1);
  const cleanFolder = folder.replace(/^\/+|\/+$/g, "");
  return {
    publicId: cleanFolder ? `${cleanFolder}/${baseId}` : baseId,
    format,
  };
}

/** Standard Cloudinary REST API signature: sorted `k=v&...` + api_secret, SHA-1 hex. */
export function signCloudinaryParams(
  params: Record<string, string | number | boolean | undefined>,
  apiSecret: string,
): string {
  const toSign = Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== "")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
  return createHash("sha1").update(`${toSign}${apiSecret}`).digest("hex");
}

/** Cloudinary `s--<8-char base64url>--` signature for delivery URLs. */
function signDeliveryPath(pathToSign: string, apiSecret: string): string {
  return createHash("sha1")
    .update(`${pathToSign}${apiSecret}`)
    .digest("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .slice(0, 8);
}

function nowUnixSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

/** Creates signed form fields so the browser can POST a file directly to Cloudinary. */
export function createCloudinaryUploadTicket(
  storagePath: string,
  options: { timestamp?: number } = {},
): CloudinaryUploadTicket | null {
  const config = getCloudinaryConfig();
  if (!config) return null;

  const { publicId } = toCloudinaryAsset(storagePath, config.folder);
  const timestamp = String(options.timestamp ?? nowUnixSeconds());
  const signedParams = {
    allowed_formats: CLOUDINARY_ALLOWED_FORMATS,
    overwrite: "false",
    public_id: publicId,
    timestamp,
    type: CLOUDINARY_DELIVERY_TYPE,
  } as const;

  const signature = signCloudinaryParams(signedParams, config.apiSecret);
  return {
    uploadUrl: `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/image/upload`,
    fields: {
      api_key: config.apiKey,
      timestamp,
      signature,
      public_id: publicId,
      type: CLOUDINARY_DELIVERY_TYPE,
      overwrite: "false",
      allowed_formats: CLOUDINARY_ALLOWED_FORMATS,
    },
  };
}

/**
 * Signed CDN delivery URL for an `authenticated` product image (used for admin
 * previews). Never includes the API key or secret.
 */
export function createCloudinarySignedDeliveryUrl(storagePath: string): string | null {
  const config = getCloudinaryConfig();
  if (!config) return null;

  const { publicId, format } = toCloudinaryAsset(storagePath, config.folder);
  const assetPath = `${publicId}.${format}`;
  const sig = signDeliveryPath(assetPath, config.apiSecret);
  return `https://res.cloudinary.com/${encodeURIComponent(config.cloudName)}/image/${CLOUDINARY_DELIVERY_TYPE}/s--${sig}--/${assetPath}`;
}

/** Short-lived signed REST API download URL for fetching original image bytes on the server. */
export function createCloudinaryDownloadUrl(
  storagePath: string,
  expiresInSeconds = 300,
): string | null {
  const config = getCloudinaryConfig();
  if (!config) return null;

  const { publicId, format } = toCloudinaryAsset(storagePath, config.folder);
  const timestamp = nowUnixSeconds();
  const expiresAt = timestamp + expiresInSeconds;
  const signedParams = {
    expires_at: expiresAt,
    format,
    public_id: publicId,
    timestamp,
    type: CLOUDINARY_DELIVERY_TYPE,
  };
  const signature = signCloudinaryParams(signedParams, config.apiSecret);

  const query = new URLSearchParams({
    public_id: publicId,
    format,
    type: CLOUDINARY_DELIVERY_TYPE,
    timestamp: String(timestamp),
    expires_at: String(expiresAt),
    api_key: config.apiKey,
    signature,
  });
  return `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/image/download?${query.toString()}`;
}

/** Downloads an image's raw bytes from Cloudinary via the signed download API. */
export async function downloadCloudinaryImage(
  storagePath: string,
): Promise<CloudinaryDownloadResult> {
  const url = createCloudinaryDownloadUrl(storagePath);
  if (!url) return { ok: false, status: 503 };

  let response: Response;
  try {
    response = await fetch(url, { cache: "no-store" });
  } catch {
    return { ok: false, status: 503 };
  }

  if (!response.ok) return { ok: false, status: response.status };
  const bytes = new Uint8Array(await response.arrayBuffer());
  return {
    ok: true,
    bytes,
    contentType: response.headers.get("content-type"),
  };
}

/**
 * Deletes a single image from Cloudinary (`invalidate=true` purges CDN copies).
 * Treats `"not found"` as success since the asset is already gone.
 */
export async function deleteCloudinaryImage(
  storagePath: string,
): Promise<{ ok: boolean; error?: string }> {
  const config = getCloudinaryConfig();
  if (!config) return { ok: false, error: "Cloudinary is not configured." };

  const { publicId } = toCloudinaryAsset(storagePath, config.folder);
  const timestamp = String(nowUnixSeconds());
  const signedParams = {
    invalidate: "true",
    public_id: publicId,
    timestamp,
    type: CLOUDINARY_DELIVERY_TYPE,
  };
  const signature = signCloudinaryParams(signedParams, config.apiSecret);

  const body = new URLSearchParams({
    public_id: publicId,
    type: CLOUDINARY_DELIVERY_TYPE,
    invalidate: "true",
    timestamp,
    api_key: config.apiKey,
    signature,
  });

  let response: Response;
  try {
    response = await fetch(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/image/destroy`,
      { method: "POST", body, cache: "no-store" },
    );
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Network error" };
  }

  if (!response.ok) {
    return { ok: false, error: `Cloudinary destroy failed (HTTP ${response.status})` };
  }

  try {
    const json = (await response.json()) as { result?: string; error?: { message?: string } };
    if (json.result === "ok" || json.result === "not found") return { ok: true };
    return { ok: false, error: json.error?.message ?? `Unexpected result: ${String(json.result)}` };
  } catch {
    return { ok: false, error: "Invalid JSON response from Cloudinary." };
  }
}

/** Deletes multiple product images from Cloudinary and returns how many succeeded. */
export async function deleteCloudinaryImages(
  storagePaths: string[],
): Promise<{ deleted: number; errors: string[] }> {
  let deleted = 0;
  const errors: string[] = [];
  for (const path of storagePaths) {
    const result = await deleteCloudinaryImage(path);
    if (result.ok) {
      deleted += 1;
    } else if (result.error) {
      errors.push(`${path}: ${result.error}`);
    }
  }
  return { deleted, errors };
}

/** Calls Cloudinary's Admin ping endpoint for `/admin/system-health`. */
export async function pingCloudinary(): Promise<{ ok: boolean; detail: string }> {
  const config = getCloudinaryConfig();
  if (!config) {
    return {
      ok: false,
      detail: "Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET.",
    };
  }

  const auth = Buffer.from(`${config.apiKey}:${config.apiSecret}`).toString("base64");
  try {
    const response = await fetch(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/ping`,
      {
        headers: { Authorization: `Basic ${auth}` },
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      },
    );
    if (response.ok) {
      return { ok: true, detail: `Connected (${config.cloudName})` };
    }
    return { ok: false, detail: `HTTP ${response.status} from Cloudinary` };
  } catch (error) {
    return {
      ok: false,
      detail: error instanceof Error ? error.message : "Could not reach Cloudinary",
    };
  }
}
