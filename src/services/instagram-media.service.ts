import "server-only";

import type { MediaSync } from "@/lib/instagram/media";
import { createClient } from "@/lib/supabase/server";
import {
  MEDIA_PAGE_SIZE,
  NO_PRODUCT,
  type MediaListParams,
} from "@/lib/validations/instagram-media";
import type { ActionResult } from "@/types/action";
import type { Database } from "@/types/database";

/**
 * Posts saved by the sync-instagram-media Edge Function. Queries run as the
 * signed-in admin (RLS), who may change only a post's product.
 */

type SearchRow = Database["public"]["Functions"]["search_instagram_media"]["Returns"][number];
export type MediaItem = Omit<SearchRow, "total_count">;
export type MediaList = { rows: MediaItem[]; total: number; page: number; pageCount: number };

/** Without an account ID, posts of all earlier accounts. */
export async function searchMedia(
  accountId: string | null,
  params: MediaListParams,
): Promise<MediaList> {
  const supabase = await createClient();
  const unlinked = params.product === NO_PRODUCT;
  const { data, error } = await supabase.rpc("search_instagram_media", {
    p_account_id: accountId ?? undefined,
    p_query: params.q,
    p_type: params.type,
    p_product_id: unlinked ? undefined : params.product,
    p_unlinked: unlinked,
    p_automation: params.automation,
    p_availability: params.availability,
    p_sort: params.sort,
    p_limit: MEDIA_PAGE_SIZE,
    p_offset: (params.page - 1) * MEDIA_PAGE_SIZE,
  });
  if (error) throw new Error("Could not load the posts.", { cause: error });
  // Past the last page there are no rows, hence no total: show the first page.
  if (data.length === 0 && params.page > 1) return searchMedia(accountId, { ...params, page: 1 });

  const total = Number(data[0]?.total_count ?? 0);
  return {
    rows: data.map(({ total_count: _total, ...row }) => row),
    total,
    page: params.page,
    pageCount: Math.max(1, Math.ceil(total / MEDIA_PAGE_SIZE)),
  };
}

export async function getMediaSync(accountId: string): Promise<MediaSync | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("instagram_media_sync")
    .select(
      "status, started_at, finished_at, last_completed_at, fetched_count, missing_count, captions_available, error, retry_at",
    )
    .eq("instagram_account_id", accountId)
    .maybeSingle();
  if (error) throw new Error("Could not load the sync status.", { cause: error });
  return data;
}

/** What a single post's automation status doesn't show. */
export async function getAutomationScope(): Promise<{
  /** The global switch: while it's off, no automation replies. */
  switchedOn: boolean;
  /** Enabled automations without a post apply to every post. */
  forAllPosts: number;
}> {
  const supabase = await createClient();
  const [setting, general] = await Promise.all([
    supabase.from("settings").select("value").eq("key", "automations.enabled").maybeSingle(),
    supabase
      .from("automations")
      .select("id", { count: "exact", head: true })
      .is("reel_id", null)
      .eq("is_enabled", true),
  ]);
  const error = setting.error ?? general.error;
  if (error) throw new Error("Could not load the automation status.", { cause: error });
  return { switchedOn: setting.data?.value === true, forAllPosts: general.count ?? 0 };
}

export async function setMediaProduct(
  mediaId: string,
  productId: string | null,
): Promise<ActionResult> {
  const supabase = await createClient();
  if (productId) {
    const { data: product, error } = await supabase
      .from("products")
      .select("archived_at")
      .eq("id", productId)
      .maybeSingle();
    if (error) return { ok: false, error: "Could not load the product. Try again." };
    if (!product) return { ok: false, error: "This product no longer exists." };
    if (product.archived_at) {
      return { ok: false, error: "This product is archived. Restore it first." };
    }
  }
  const { data, error } = await supabase
    .from("instagram_reels")
    .update({ product_id: productId })
    .eq("id", mediaId)
    .select("id");
  if (error) {
    console.error("[instagram-media] set product", error.message);
    return { ok: false, error: "Could not save the product. Try again." };
  }
  if (data.length === 0) return { ok: false, error: "This post no longer exists." };
  return {
    ok: true,
    data: undefined,
    message: productId ? "Product linked to the post." : "Product removed from the post.",
  };
}
