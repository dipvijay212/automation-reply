import { connection, type NextRequest } from "next/server";

import { downloadCloudinaryImage } from "@/lib/cloudinary/server";
import {
  PRODUCT_IMAGE_EXTENSIONS,
  isProductImagePath,
  type ProductImageType,
} from "@/lib/product-images/config";
import { createAdminClient } from "@/lib/supabase/admin";
import { createPublicClient } from "@/lib/supabase/public";

const TYPE_BY_EXTENSION = Object.fromEntries(
  Object.entries(PRODUCT_IMAGE_EXTENSIONS).map(([type, ext]) => [ext, type]),
) as Record<string, ProductImageType>;

/**
 * Serves images of PUBLISHED products stored in Cloudinary (`authenticated`).
 * Checks `public.is_published_product_image` with the anon role first; if that
 * migration has not been pushed yet (PGRST202/42883), checks the identical
 * rules directly so published images continue working instead of returning 503.
 *
 * Paths are unique per upload and files are never overwritten, so the bytes
 * behind a URL never change. Cache lifetimes are kept short anyway, because
 * unpublishing a product must hide its image within about 5 minutes.
 */
export async function GET(
  _request: NextRequest,
  ctx: RouteContext<"/media/product-images/[...path]">,
) {
  await connection();
  const { path } = await ctx.params;
  const name = path.join("/");

  if (!isProductImagePath(name)) return notFound();

  const allowed = await checkPublished(name);
  if (allowed === null) return unavailable();
  if (!allowed) return notFound();

  const download = await downloadCloudinaryImage(name);
  if (!download.ok) {
    console.error("[media] cloudinary download failed", { path: name, status: download.status });
    if (download.status === 404) return notFound();
    return unavailable();
  }

  const extension = name.slice(name.lastIndexOf(".") + 1);
  return new Response(download.bytes as BodyInit, {
    headers: {
      "Content-Type":
        TYPE_BY_EXTENSION[extension] ?? download.contentType ?? "application/octet-stream",
      "Content-Length": String(download.bytes.byteLength),
      "Cache-Control": "public, max-age=300, s-maxage=300, stale-while-revalidate=60",
      "Content-Disposition": "inline",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}

async function checkPublished(name: string): Promise<boolean | null> {
  const { data: allowed, error: policyError } = await createPublicClient().rpc(
    "is_published_product_image",
    { p_name: name },
  );

  if (!policyError) return allowed === true;

  const isMissingRpc =
    policyError.code === "PGRST202" ||
    policyError.code === "42883" ||
    /is_published_product_image/i.test(policyError.message ?? "");

  if (!isMissingRpc) {
    console.error("[media] is_published_product_image failed", policyError.message);
    return null;
  }

  return checkPublishedFallback(name);
}

async function checkPublishedFallback(name: string): Promise<boolean | null> {
  const page = await createPublicClient().rpc("get_public_page");
  if (page.error) {
    console.error("[media] get_public_page failed", page.error.message);
    return null;
  }
  if (page.data?.[0]?.enabled !== true) return false;

  const admin = createAdminClient();
  const { data: image, error: imageError } = await admin
    .from("product_images")
    .select("id, product_id, status")
    .eq("storage_path", name)
    .maybeSingle();
  if (imageError) {
    console.error("[media] product_images lookup failed", imageError.message);
    return null;
  }
  if (!image || image.status !== "ready") return false;

  const { data: product, error: productError } = await admin
    .from("products")
    .select("id, image_id, is_public")
    .eq("id", image.product_id)
    .maybeSingle();
  if (productError) {
    console.error("[media] products lookup failed", productError.message);
    return null;
  }
  return Boolean(product && product.is_public && product.image_id === image.id);
}

function unavailable() {
  return new Response("Image temporarily unavailable", {
    status: 503,
    headers: { "Cache-Control": "no-store", "Retry-After": "30" },
  });
}

function notFound() {
  return new Response("Not found", {
    status: 404,
    headers: { "Cache-Control": "public, max-age=60" },
  });
}
