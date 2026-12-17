import "server-only";

import { cacheLife, cacheTag } from "next/cache";
import { connection } from "next/server";
import { z } from "zod";

import { createPublicClient } from "@/lib/supabase/public";
import {
  SHOP_PAGE_SIZE,
  publishedProductSchema,
  type PublishedProduct,
  type ShopParams,
} from "@/lib/validations/shop";

/**
 * The public product page. Everything is read as the anon role through
 * database functions, which return only public products and links approved for
 * the page, and nothing at all while the page is switched off.
 */

/** Cache tag to refresh after product, link or page changes: `updateTag(CATALOG_TAG)`. */
export const CATALOG_TAG = "catalog";

/**
 * Admin changes refresh the cache at once. Server instances that miss that
 * signal still drop withdrawn links within 5 minutes.
 */
const CACHE_LIFE = { stale: 60, revalidate: 60, expire: 300 };

export type PublicPage = {
  enabled: boolean;
  contactEmail: string | null;
  /** Views and shopping clicks are counted, and the privacy policy says so. */
  countsClicks: boolean;
};

export type BrandConfig = { brandName: string; brandLogoUrl: string; tagline: string };

export async function getBrandConfig(): Promise<BrandConfig> {
  "use cache";
  cacheTag(CATALOG_TAG);
  cacheLife(CACHE_LIFE);

  const { data, error } = await createPublicClient().rpc("get_brand_config");
  if (error) throw new Error(`Failed to load brand config: ${error.message}`);
  const row = data[0];
  return {
    brandName: row?.brand_name || "DealKhoj",
    brandLogoUrl: row?.brand_logo_url || "",
    tagline: row?.tagline || "Discover More. Spend Less.",
  };
}

export async function getBrandConfigOrDefault(): Promise<BrandConfig> {
  await connection();
  try {
    return await getBrandConfig();
  } catch {
    return {
      brandName: "DealKhoj",
      brandLogoUrl: "",
      tagline: "Discover More. Spend Less.",
    };
  }
}

export async function getPublicPage(): Promise<PublicPage> {
  "use cache";
  cacheTag(CATALOG_TAG);
  cacheLife(CACHE_LIFE);

  const { data, error } = await createPublicClient().rpc("get_public_page");
  if (error) throw new Error(`Failed to load the page settings: ${error.message}`);
  return {
    enabled: data[0]?.enabled === true,
    contactEmail: data[0]?.contact_email ?? null,
    countsClicks: data[0]?.clicks_enabled === true,
  };
}

/** For the header, footer and legal pages, which must work without the database. */
export async function getPublicPageOrDefault(): Promise<PublicPage> {
  await connection();
  try {
    return await getPublicPage();
  } catch (error) {
    console.error("[catalog] page settings", (error as Error).message);
    // Unknown: the privacy policy must not deny counting that may be going on.
    return { enabled: false, contactEmail: null, countsClicks: true };
  }
}

export type PublishedProductList = {
  products: PublishedProduct[];
  total: number;
  page: number;
  pageCount: number;
};

export async function getPublishedProducts(
  options: Partial<ShopParams> & { featuredOnly?: boolean; limit?: number } = {},
): Promise<PublishedProductList> {
  "use cache";
  cacheTag(CATALOG_TAG);
  cacheLife(CACHE_LIFE);

  const limit = options.limit ?? SHOP_PAGE_SIZE;
  const load = async (page: number) => {
    const { data, error } = await createPublicClient().rpc("get_published_products", {
      p_query: options.q,
      p_category: options.category,
      p_retailer: options.retailer,
      p_featured_only: options.featuredOnly ?? false,
      p_limit: limit,
      p_offset: (page - 1) * limit,
    });
    if (error) throw new Error(`Failed to load products: ${error.message}`);
    return data;
  };

  let page = options.page ?? 1;
  let rows = await load(page);
  // Past the last page there are no rows, hence no total: show the first page.
  if (rows.length === 0 && page > 1) rows = await load((page = 1));
  const total = Number(rows[0]?.total_count ?? 0);
  return {
    products: z.array(publishedProductSchema).parse(rows),
    total,
    page,
    pageCount: Math.max(1, Math.ceil(total / limit)),
  };
}

export async function getPublishedProduct(code: string): Promise<PublishedProduct | null> {
  "use cache";
  cacheTag(CATALOG_TAG);
  cacheLife(CACHE_LIFE);

  const { data, error } = await createPublicClient().rpc("get_published_product", {
    p_code: code,
  });
  if (error) throw new Error(`Failed to load product: ${error.message}`);
  return data[0] ? publishedProductSchema.parse(data[0]) : null;
}

export async function getPublishedFilters(): Promise<{
  categories: string[];
  retailers: string[];
}> {
  "use cache";
  cacheTag(CATALOG_TAG);
  cacheLife(CACHE_LIFE);

  const { data, error } = await createPublicClient().rpc("get_published_filters");
  if (error) throw new Error(`Failed to load filters: ${error.message}`);
  return data[0] ?? { categories: [], retailers: [] };
}
