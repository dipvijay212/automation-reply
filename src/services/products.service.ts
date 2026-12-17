import "server-only";

import type { PostgrestError } from "@supabase/supabase-js";
import { z } from "zod";

import { PRODUCT_IMAGES_BUCKET } from "@/lib/product-images/config";
import { toIstDate, todayIst, verificationTimestamp } from "@/lib/products/price-verification";
import { createClient } from "@/lib/supabase/server";
import {
  PRICE_REVERIFY_MESSAGE,
  PRODUCT_CURRENCY,
  PRODUCT_PAGE_SIZE,
  pricesChanged,
  productFormSchema,
  type ProductFormValues,
  type ProductListParams,
} from "@/lib/validations/products";
import { listProductLinks, type AffiliateLinkItem } from "@/services/affiliate-links.service";
import { loadAdminProductImage, type AdminProductImage } from "@/services/product-images.service";
import type { ActionResult } from "@/types/action";
import type { Database } from "@/types/database";
import type { Product } from "@/types/domain";

/**
 * Admin product management. Every query runs as the signed-in admin, so RLS
 * applies; multi-row operations are database functions (atomic). Callers
 * (pages, Server Actions) must check the admin session first.
 */

type SearchRow = Database["public"]["Functions"]["search_products"]["Returns"][number];

export type ProductListItem = Omit<SearchRow, "total_count"> & {
  /** Signed URL of the stored image, or the legacy external URL. */
  thumbnailUrl: string | null;
};

export type ProductList = {
  rows: ProductListItem[];
  total: number;
  page: number;
  pageCount: number;
};

export type ProductDetail = {
  product: Product;
  image: AdminProductImage | null;
  links: AffiliateLinkItem[];
  automations: { id: string; name: string; is_enabled: boolean; trigger_type: string }[];
  clickCount: number;
  priceVerificationIntervalDays: number;
};

const THUMBNAIL_SECONDS = 60 * 60;

// -----------------------------------------------------------------------------
// Errors
// -----------------------------------------------------------------------------
function log(event: string, error: unknown) {
  console.error(`[products] ${event}`, (error as { message?: string })?.message ?? error);
}

const fail = (error: string, fieldErrors?: Record<string, string[]>): ActionResult<never> => ({
  ok: false,
  error,
  fieldErrors,
});

/** Turns database errors into messages an admin can act on. */
export function productDbError(error: PostgrestError, fallback: string): ActionResult<never> {
  const text = `${error.message} ${error.details ?? ""}`;
  switch (error.code) {
    case "23505":
      if (text.includes("products_slug_key")) {
        return fail("Please fix the highlighted fields.", {
          slug: ["Another product already uses this slug"],
        });
      }
      return fail("This product conflicts with an existing one. Refresh and try again.");
    case "23514":
      if (text.includes("products_archived_not_published")) {
        return fail("Archived products can't be published. Restore it first.");
      }
      if (text.includes("products_price_verified_when_priced")) {
        return fail("Please fix the highlighted fields.", {
          priceVerifiedOn: ["Enter the date you checked this price"],
        });
      }
      return fail("Some values aren't allowed. Check the form and try again.");
    case "P0002":
    case "PGRST116":
      return fail("This product no longer exists.");
    case "DK001":
      return fail("Archive the product before deleting it.");
    case "DK002":
      return fail(
        "Automations use this product. Delete or reassign them first, or keep the product archived.",
      );
    case "DK003":
      return fail(
        "This product has click history. Keep it archived so your analytics stay complete.",
      );
    case "42501":
      return fail("You don't have permission to do that.");
    default:
      log(fallback, error);
      return fail(fallback);
  }
}

// -----------------------------------------------------------------------------
// Read
// -----------------------------------------------------------------------------
export async function searchProducts(params: ProductListParams): Promise<ProductList> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("search_products", {
    p_query: params.q,
    p_category: params.category,
    p_status: params.status,
    p_retailer: params.retailer,
    p_min_price: params.min,
    p_max_price: params.max,
    p_sort: params.sort,
    p_limit: PRODUCT_PAGE_SIZE,
    p_offset: (params.page - 1) * PRODUCT_PAGE_SIZE,
  });
  if (error) throw new Error("Could not load products.", { cause: error });
  // Past the last page (e.g. after deleting) there are no rows, hence no
  // total: show the first page instead.
  if (data.length === 0 && params.page > 1) return searchProducts({ ...params, page: 1 });

  const total = Number(data[0]?.total_count ?? 0);
  const paths = data.map((row) => row.image_path).filter((p): p is string => Boolean(p));
  const signed = new Map<string, string>();
  if (paths.length > 0) {
    const { data: urls } = await supabase.storage
      .from(PRODUCT_IMAGES_BUCKET)
      .createSignedUrls(paths, THUMBNAIL_SECONDS);
    for (const url of urls ?? []) {
      if (url.path && url.signedUrl) signed.set(url.path, url.signedUrl);
    }
  }

  return {
    rows: data.map(({ total_count: _total, ...row }) => ({
      ...row,
      thumbnailUrl: (row.image_path && signed.get(row.image_path)) || row.image_url,
    })),
    total,
    page: params.page,
    pageCount: Math.max(1, Math.ceil(total / PRODUCT_PAGE_SIZE)),
  };
}

export async function listProductCategories(): Promise<string[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("list_product_categories");
  if (error) throw new Error("Could not load categories.", { cause: error });
  return data ?? [];
}

export async function getProductDetail(id: string): Promise<ProductDetail | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const supabase = await createClient();

  const { data: product, error } = await supabase
    .from("products")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error("Could not load the product.", { cause: error });
  if (!product) return null;

  const [links, automations, clicks, image, intervalSetting] = await Promise.all([
    listProductLinks(id),
    supabase
      .from("automations")
      .select("id, name, is_enabled, trigger_type")
      .eq("product_id", id)
      .order("created_at"),
    supabase.rpc("product_click_count", { p_product_id: id }),
    product.image_id ? loadAdminProductImage(supabase, product.image_id) : Promise.resolve(null),
    supabase
      .from("settings")
      .select("value")
      .eq("key", "catalog.price_verification_interval_days")
      .maybeSingle(),
  ]);
  if (automations.error) {
    throw new Error("Could not load automations.", { cause: automations.error });
  }
  if (clicks.error) throw new Error("Could not load the clicks.", { cause: clicks.error });
  const rawInterval = Number(intervalSetting.data?.value);
  const priceVerificationIntervalDays =
    Number.isInteger(rawInterval) && rawInterval >= 1 && rawInterval <= 365 ? rawInterval : 7;

  return {
    product,
    image,
    links,
    automations: automations.data,
    clickCount: Number(clicks.data ?? 0),
    priceVerificationIntervalDays,
  };
}

// -----------------------------------------------------------------------------
// Create / update
// -----------------------------------------------------------------------------
function toRow(values: ProductFormValues, previousVerifiedAt: string | null, currency?: string) {
  return {
    name: values.name,
    slug: values.slug,
    description: values.description ?? null,
    category: values.category ?? null,
    display_price: values.displayPrice ?? null,
    original_price: values.originalPrice ?? null,
    currency: currency && /^[A-Z]{3}$/.test(currency) ? currency : PRODUCT_CURRENCY,
    price_last_verified_at: values.priceVerifiedOn
      ? verificationTimestamp(values.priceVerifiedOn, previousVerifiedAt)
      : null,
    is_active: values.isActive,
    is_published: values.isPublished,
    is_featured: values.isFeatured,
  };
}

function invalid(error: z.ZodError): ActionResult<never> {
  return fail("Please fix the highlighted fields.", z.flattenError(error).fieldErrors);
}

export async function createProduct(
  input: unknown,
): Promise<ActionResult<{ id: string; productCode: string }>> {
  const parsed = productFormSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const supabase = await createClient();
  const currencySetting = await supabase
    .from("settings")
    .select("value")
    .eq("key", "catalog.default_currency")
    .maybeSingle();
  const defaultCurrency =
    typeof currencySetting.data?.value === "string" ? currencySetting.data.value : undefined;
  // product_code is assigned by the database (sequence + trigger).
  const { data, error } = await supabase
    .from("products")
    .insert(toRow(parsed.data, null, defaultCurrency))
    .select("id, product_code")
    .single();
  if (error) return productDbError(error, "Could not create the product. Try again.");

  return {
    ok: true,
    data: { id: data.id, productCode: data.product_code },
    message: `Product ${data.product_code} created.`,
  };
}

export async function updateProduct(
  id: string,
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const parsed = productFormSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  const supabase = await createClient();
  const { data: current, error: loadError } = await supabase
    .from("products")
    .select("display_price, original_price, price_last_verified_at, archived_at")
    .eq("id", id)
    .maybeSingle();
  if (loadError) return productDbError(loadError, "Could not load the product. Try again.");
  if (!current) return fail("This product no longer exists.");

  // A changed price needs a fresh check: never let an old date vouch for a new price.
  const previousDate = current.price_last_verified_at
    ? toIstDate(current.price_last_verified_at)
    : null;
  if (
    values.displayPrice !== undefined &&
    pricesChanged(
      { displayPrice: current.display_price, originalPrice: current.original_price },
      values,
    ) &&
    values.priceVerifiedOn === previousDate &&
    previousDate !== todayIst()
  ) {
    return fail("Please fix the highlighted fields.", {
      priceVerifiedOn: [PRICE_REVERIFY_MESSAGE],
    });
  }

  if (current.archived_at && values.isPublished) {
    return fail("Archived products can't be published. Restore it first.");
  }

  const { error } = await supabase
    .from("products")
    .update(toRow(values, current.price_last_verified_at))
    .eq("id", id);
  if (error) return productDbError(error, "Could not save the product. Try again.");
  return { ok: true, data: { id }, message: "Product saved." };
}

// -----------------------------------------------------------------------------
// Duplicate / archive / restore / delete
// -----------------------------------------------------------------------------
export async function duplicateProduct(id: string): Promise<ActionResult<{ id: string }>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("duplicate_product", { p_id: id });
  if (error) return productDbError(error, "Could not duplicate the product. Try again.");
  return {
    ok: true,
    data: { id: data },
    message:
      "Copy created as inactive and unpublished. Its image wasn't copied, and its links have every channel off.",
  };
}

export type ArchiveImpact = { activeAutomations: { id: string; name: string }[] };

/** What archiving would affect, for the confirmation dialog. */
export async function getArchiveImpact(id: string): Promise<ActionResult<ArchiveImpact>> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("automations")
    .select("id, name")
    .eq("product_id", id)
    .eq("is_enabled", true)
    .order("name");
  if (error) return productDbError(error, "Could not check automations. Try again.");
  return { ok: true, data: { activeAutomations: data } };
}

export async function archiveProduct(
  id: string,
  pauseAutomations: boolean,
): Promise<ActionResult<{ paused: number }>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("archive_product", {
    p_id: id,
    p_pause_automations: pauseAutomations,
  });
  if (error) return productDbError(error, "Could not archive the product. Try again.");
  const paused = data ?? 0;
  return {
    ok: true,
    data: { paused },
    message:
      paused > 0
        ? `Product archived and ${paused} automation${paused === 1 ? "" : "s"} paused.`
        : "Product archived.",
  };
}

export async function restoreProduct(id: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("restore_product", { p_id: id });
  if (error) return productDbError(error, "Could not restore the product. Try again.");
  return {
    ok: true,
    data: undefined,
    message: "Product restored as inactive and unpublished.",
  };
}

export async function deleteProduct(id: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: paths, error } = await supabase.rpc("delete_product", { p_id: id });
  if (error) return productDbError(error, "Could not delete the product. Try again.");

  // Rows are gone (cascade); remove the files. Failures are swept by the
  // product image cleanup job ("missing_row").
  if (paths && paths.length > 0) {
    const removed = await supabase.storage.from(PRODUCT_IMAGES_BUCKET).remove(paths);
    if (removed.error) log("image file delete failed (cleanup job will retry)", removed.error);
  }
  return { ok: true, data: undefined, message: "Product deleted." };
}
