// Runtime-agnostic (Deno + Node) Cloudinary video signing & destroy helpers.
// Uses Web Crypto SHA-1 so Edge Functions and Next.js / Vitest share one implementation.

export type CloudinaryVideoDeliveryType = "authenticated" | "upload";

/** Strict namespace check: ONLY temporary staging videos may ever be destroyed. */
export function isValidReelStagingPublicId(publicId: string): boolean {
  if (!publicId || publicId.includes("..") || publicId.includes("products/")) return false;
  return /(?:^|\/)reels-staging\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/i.test(publicId);
}

async function sha1Bytes(input: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(input));
  return new Uint8Array(digest);
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_");
}

/** Standard Cloudinary REST API signature: sorted `k=v&...` + api_secret, SHA-1 hex. */
export async function signCloudinaryParamsAsync(
  params: Record<string, string | number | boolean | undefined>,
  apiSecret: string,
): Promise<string> {
  const toSign = Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== "")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
  return bytesToHex(await sha1Bytes(`${toSign}${apiSecret}`));
}

/**
 * Builds the direct HTTPS video URL passed to Meta's `POST /{ig-user-id}/media`.
 * Uses Cloudinary's `s--<8-char base64url>--` signature for `authenticated`
 * delivery so Meta can download the video without any API keys in the URL.
 */
export async function buildCloudinaryVideoDeliveryUrl(input: {
  cloudName: string;
  apiSecret: string;
  publicId: string;
  format: string;
  deliveryType: CloudinaryVideoDeliveryType;
}): Promise<string> {
  const cleanCloud = encodeURIComponent(input.cloudName.trim());
  const cleanPublicId = input.publicId.replace(/^\/+|\/+$/g, "");
  const cleanFormat = input.format.replace(/^\./, "").toLowerCase();
  const assetPath = `${cleanPublicId}.${cleanFormat}`;

  if (input.deliveryType === "upload") {
    return `https://res.cloudinary.com/${cleanCloud}/video/upload/${assetPath}`;
  }

  const sig = bytesToBase64Url(await sha1Bytes(`${assetPath}${input.apiSecret}`)).slice(0, 8);
  return `https://res.cloudinary.com/${cleanCloud}/video/authenticated/s--${sig}--/${assetPath}`;
}

/**
 * Deletes a single temporary staging video from Cloudinary (`invalidate=true`
 * purges CDN edge copies). Treats `"not found"` as success.
 */
export async function destroyCloudinaryVideo(input: {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  publicId: string;
  deliveryType: CloudinaryVideoDeliveryType;
  fetchImpl?: typeof fetch;
  nowUnixSeconds?: number;
}): Promise<{ ok: boolean; result?: string; error?: string }> {
  if (!isValidReelStagingPublicId(input.publicId)) {
    return {
      ok: false,
      error: `Refused to delete non-staging Cloudinary asset: ${input.publicId}`,
    };
  }
  const doFetch = input.fetchImpl ?? fetch;
  const timestamp = String(input.nowUnixSeconds ?? Math.floor(Date.now() / 1000));
  const signature = await signCloudinaryParamsAsync(
    {
      invalidate: "true",
      public_id: input.publicId,
      timestamp,
      type: input.deliveryType,
    },
    input.apiSecret,
  );

  const body = new URLSearchParams({
    public_id: input.publicId,
    type: input.deliveryType,
    invalidate: "true",
    timestamp,
    api_key: input.apiKey,
    signature,
  });

  let response: Response;
  try {
    response = await doFetch(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(input.cloudName)}/video/destroy`,
      { method: "POST", body, signal: AbortSignal.timeout(15_000) },
    );
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Network error reaching Cloudinary",
    };
  }

  if (!response.ok) {
    return { ok: false, error: `Cloudinary destroy failed (HTTP ${response.status})` };
  }

  try {
    const json = (await response.json()) as { result?: string; error?: { message?: string } };
    if (json.result === "ok" || json.result === "not found") {
      return { ok: true, result: json.result };
    }
    return {
      ok: false,
      error: json.error?.message ?? `Unexpected Cloudinary result: ${String(json.result)}`,
    };
  } catch {
    return { ok: false, error: "Invalid JSON response from Cloudinary" };
  }
}
