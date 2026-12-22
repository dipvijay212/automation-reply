import "server-only";

import type { PostgrestError } from "@supabase/supabase-js";
import { z } from "zod";

import { toIstDate, todayIst, verificationTimestamp } from "@/lib/products/price-verification";
import { createClient } from "@/lib/supabase/server";
import {
  LINK_PAGE_SIZE,
  affiliateLinkFormSchema,
  isSupportedNetwork,
  isSupportedRetailer,
  type AffiliateLinkFormValues,
  type LinkListParams,
} from "@/lib/validations/affiliate-links";
import type { ActionResult } from "@/types/action";
import type { Database, Json } from "@/types/database";
import type { AffiliateLink } from "@/types/domain";

/**
 * Affiliate links, entered by hand from the affiliate platform. Nothing here
 * generates links, calls a retailer or changes a URL. Queries run as the
 * signed-in admin (RLS); database triggers enforce URL safety and channel
 * confirmations again.
 */

type SearchRow = Database["public"]["Functions"]["search_affiliate_links"]["Returns"][number];
type SearchArgs = Database["public"]["Functions"]["search_affiliate_links"]["Args"];

export type AffiliateLinkItem = Omit<SearchRow, "total_count">;
export type AffiliateLinkList = {
  rows: AffiliateLinkItem[];
  total: number;
  page: number;
  pageCount: number;
};
export type ProductOption = {
  id: string;
  name: string;
  product_code: string;
  display_price: number | null;
  price_last_verified_at: string | null;
};

const FIX_FIELDS = "Please fix the highlighted fields.";

const fail = (error: string, fieldErrors?: Record<string, string[]>): ActionResult<never> => ({
  ok: false,
  error,
  fieldErrors,
});

function dbError(error: PostgrestError, fallback: string): ActionResult<never> {
  const text = `${error.message} ${error.details ?? ""}`;
  if (text.includes("affiliate_links_product_affiliate_url_key")) {
    return fail(FIX_FIELDS, { affiliateUrl: ["This product already has this affiliate link"] });
  }
  if (text.includes("affiliate_links_unsafe_url")) {
    return fail("Only plain https:// links can be saved.");
  }
  if (text.includes("affiliate_links_channels_approved")) {
    return fail(
      "A channel is missing its confirmation. Refresh the page and confirm the program's terms again.",
    );
  }
  if (error.code === "23503") return fail("This product no longer exists.");
  if (error.code === "42501") return fail("You don't have permission to do that.");
  console.error(`[affiliate-links] ${fallback}`, error.message);
  return fail(fallback);
}

// -----------------------------------------------------------------------------
// Read
// -----------------------------------------------------------------------------
async function search(args: SearchArgs) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("search_affiliate_links", args);
  if (error) throw new Error("Could not load affiliate links.", { cause: error });
  return {
    total: Number(data[0]?.total_count ?? 0),
    rows: data.map(({ total_count: _total, ...row }) => row),
  };
}

export async function searchAffiliateLinks(params: LinkListParams): Promise<AffiliateLinkList> {
  const { rows, total } = await search({
    p_query: params.q,
    p_product_id: params.product,
    p_retailer: params.retailer,
    p_network: params.network,
    p_is_active: params.status ? params.status === "active" : undefined,
    p_verification: params.verification,
    p_channel: params.channel,
    p_sort: params.sort,
    p_limit: LINK_PAGE_SIZE,
    p_offset: (params.page - 1) * LINK_PAGE_SIZE,
  });
  // Past the last page there are no rows, hence no total: show the first page.
  if (rows.length === 0 && params.page > 1) return searchAffiliateLinks({ ...params, page: 1 });
  return {
    rows,
    total,
    page: params.page,
    pageCount: Math.max(1, Math.ceil(total / LINK_PAGE_SIZE)),
  };
}

/** All links of one product. */
export async function listProductLinks(productId: string): Promise<AffiliateLinkItem[]> {
  return (await search({ p_product_id: productId, p_limit: 100 })).rows;
}

/** Products a link can be added to (not archived). */
export async function listProductOptions(): Promise<ProductOption[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("products")
    .select("id, name, product_code, display_price, price_last_verified_at")
    .is("archived_at", null)
    .order("name")
    .limit(1000);
  if (error) throw new Error("Could not load products.", { cause: error });
  return data;
}

export async function getAffiliateLink(
  id: string,
): Promise<{ link: AffiliateLink; product: ProductOption; activeAutomations: number } | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const supabase = await createClient();
  const { data: link, error } = await supabase
    .from("affiliate_links")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error("Could not load the affiliate link.", { cause: error });
  if (!link) return null;

  const [product, automations] = await Promise.all([
    supabase
      .from("products")
      .select("id, name, product_code, display_price, price_last_verified_at")
      .eq("id", link.product_id)
      .single(),
    supabase
      .from("automations")
      .select("id", { count: "exact", head: true })
      .eq("affiliate_link_id", id)
      .eq("is_enabled", true),
  ]);
  if (product.error) throw new Error("Could not load the product.", { cause: product.error });
  if (automations.error) {
    throw new Error("Could not load automations.", { cause: automations.error });
  }
  return { link, product: product.data, activeAutomations: automations.count ?? 0 };
}

// -----------------------------------------------------------------------------
// Create / update
// -----------------------------------------------------------------------------

/**
 * `{"confirmed": true}` asks the database to stamp a new confirmation; a
 * stored value is sent back unchanged. Returns the channels lacking both.
 */
function buildApprovals(values: AffiliateLinkFormValues, stored: Record<string, Json | undefined>) {
  const approvals: Record<string, Json> = {};
  const missing: string[] = [];
  for (const channel of values.channels) {
    const existing = stored[channel];
    if (values.confirmedChannels.includes(channel)) approvals[channel] = { confirmed: true };
    else if (existing !== undefined) approvals[channel] = existing;
    else missing.push(channel);
  }
  return { approvals, missing };
}

const CONFIRM_FIRST = fail(FIX_FIELDS, {
  channels: ["Confirm that the affiliate program permits each channel before enabling it"],
});

const toRow = (values: AffiliateLinkFormValues, approvals: Json, previous: string | null) => ({
  retailer: values.retailer,
  affiliate_network: values.affiliateNetwork,
  // The form asks for one link; it then also stands for the product's page.
  original_url: values.originalUrl || values.affiliateUrl,
  affiliate_url: values.affiliateUrl,
  commission_rate: values.commissionRate ?? null,
  allowed_channels: [...new Set(values.channels)],
  channel_approvals: approvals,
  is_active: values.isActive,
  verification_status: values.verificationStatus,
  last_verified_at:
    values.verificationStatus !== "unverified" && values.lastVerifiedOn
      ? verificationTimestamp(values.lastVerifiedOn, previous)
      : null,
  notes: values.notes ?? null,
});

const invalid = (error: z.ZodError) => fail(FIX_FIELDS, z.flattenError(error).fieldErrors);

export async function createAffiliateLink(
  input: unknown,
): Promise<ActionResult<{ productId: string }>> {
  const parsed = affiliateLinkFormSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;
  if (!isSupportedRetailer(values.retailer)) {
    return fail(FIX_FIELDS, { retailer: ["This retailer isn't supported yet"] });
  }
  if (!isSupportedNetwork(values.affiliateNetwork)) {
    return fail(FIX_FIELDS, { affiliateNetwork: ["This network isn't supported yet"] });
  }
  const { approvals, missing } = buildApprovals(values, {});
  if (missing.length > 0) return CONFIRM_FIRST;

  const supabase = await createClient();
  const { error } = await supabase
    .from("affiliate_links")
    .insert({ product_id: values.productId, ...toRow(values, approvals, null) });
  if (error) return dbError(error, "Could not add the link. Try again.");
  return { ok: true, data: { productId: values.productId }, message: "Affiliate link added." };
}

export async function updateAffiliateLink(
  id: string,
  input: unknown,
): Promise<ActionResult<{ productId: string }>> {
  const parsed = affiliateLinkFormSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  const supabase = await createClient();
  const { data: current, error: loadError } = await supabase
    .from("affiliate_links")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (loadError) return dbError(loadError, "Could not load the link. Try again.");
  if (!current) return fail("This affiliate link no longer exists.");

  if (!isSupportedRetailer(values.retailer) && values.retailer !== current.retailer) {
    return fail(FIX_FIELDS, { retailer: ["This retailer isn't supported yet"] });
  }
  if (
    !isSupportedNetwork(values.affiliateNetwork) &&
    values.affiliateNetwork !== current.affiliate_network
  ) {
    return fail(FIX_FIELDS, { affiliateNetwork: ["This network isn't supported yet"] });
  }

  // Confirmations were given for one program; another one has other terms.
  const programChanged =
    values.retailer !== current.retailer || values.affiliateNetwork !== current.affiliate_network;
  const stored = programChanged
    ? {}
    : ((current.channel_approvals ?? {}) as Record<string, Json | undefined>);
  const { approvals, missing } = buildApprovals(values, stored);
  if (missing.length > 0) return CONFIRM_FIRST;

  // An old check never vouches for a changed link.
  const linkChanged =
    programChanged ||
    values.affiliateUrl !== current.affiliate_url ||
    values.originalUrl !== current.original_url;
  if (
    linkChanged &&
    values.verificationStatus !== "unverified" &&
    current.last_verified_at &&
    values.lastVerifiedOn === toIstDate(current.last_verified_at) &&
    values.lastVerifiedOn !== todayIst()
  ) {
    return fail(FIX_FIELDS, {
      lastVerifiedOn: ["You changed the link: check it again, or set it to not verified"],
    });
  }

  // The product stays fixed: clicks and automations belong to this pair.
  const { data, error } = await supabase
    .from("affiliate_links")
    .update(toRow(values, approvals, linkChanged ? null : current.last_verified_at))
    .eq("id", id)
    .select("id");
  if (error) return dbError(error, "Could not save the link. Try again.");
  if (data.length === 0) return fail("This affiliate link no longer exists.");
  return { ok: true, data: { productId: current.product_id }, message: "Affiliate link saved." };
}

export async function setAffiliateLinkActive(id: string, isActive: boolean): Promise<ActionResult> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("affiliate_links")
    .update({ is_active: isActive })
    .eq("id", id)
    .select("id");
  if (error) return dbError(error, "Could not change the link. Try again.");
  if (data.length === 0) return fail("This affiliate link no longer exists.");
  return {
    ok: true,
    data: undefined,
    message: isActive ? "Link activated." : "Link deactivated. It's no longer used anywhere.",
  };
}
