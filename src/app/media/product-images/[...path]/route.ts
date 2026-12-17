import { connection, type NextRequest } from "next/server";

import {
  PRODUCT_IMAGES_BUCKET,
  PRODUCT_IMAGE_EXTENSIONS,
  isProductImagePath,
  type ProductImageType,
} from "@/lib/product-images/config";
import { createPublicClient } from "@/lib/supabase/public";

const TYPE_BY_EXTENSION = Object.fromEntries(
  Object.entries(PRODUCT_IMAGE_EXTENSIONS).map(([type, ext]) => [ext, type]),
) as Record<string, ProductImageType>;

/**
 * Serves images of PUBLISHED products from the private `product-images`
 * bucket. Downloads as the anon role, so the storage policy decides: only the
 * ready, current image of an active product is returned; anything else is a
 * 404 (drafts, replaced or pending uploads, made-up paths).
 *
 * Paths are unique per upload and files are never overwritten, so the bytes
 * behind a URL never change. Cache lifetimes are kept short anyway, because
 * unpublishing a product must hide its image: it disappears from CDN and
 * optimizer caches within about 5 minutes.
 */
export async function GET(
  _request: NextRequest,
  ctx: RouteContext<"/media/product-images/[...path]">,
) {
  await connection();
  const { path } = await ctx.params;
  const name = path.join("/");

  if (!isProductImagePath(name)) return notFound();

  const { data, error } = await createPublicClient()
    .storage.from(PRODUCT_IMAGES_BUCKET)
    .download(name);

  if (error || !data) {
    const status = (error as { status?: number } | null)?.status;
    // Storage answers 400/404 for missing *and* for policy-denied objects.
    if (!status || status === 400 || status === 404) return notFound();
    return new Response("Image temporarily unavailable", {
      status: 503,
      headers: { "Cache-Control": "no-store", "Retry-After": "30" },
    });
  }

  const extension = name.slice(name.lastIndexOf(".") + 1);
  return new Response(data.stream(), {
    headers: {
      "Content-Type": TYPE_BY_EXTENSION[extension] ?? "application/octet-stream",
      "Content-Length": String(data.size),
      "Cache-Control": "public, max-age=300, s-maxage=300, stale-while-revalidate=60",
      "Content-Disposition": "inline",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}

function notFound() {
  return new Response("Not found", {
    status: 404,
    headers: { "Cache-Control": "public, max-age=60" },
  });
}
