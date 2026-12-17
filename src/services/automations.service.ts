import "server-only";

import type { PostgrestError } from "@supabase/supabase-js";
import { z } from "zod";

import {
  checkAutomation,
  type ActiveAutomation,
  type AutomationCheck,
  type AutomationLink,
  type AutomationProduct,
  type AutomationReel,
} from "@/lib/automations/checks";
import { createClient } from "@/lib/supabase/server";
import {
  AUTOMATION_PAGE_SIZE,
  automationFormSchema,
  type AutomationListParams,
} from "@/lib/validations/automations";
import type { ActionResult } from "@/types/action";
import type { Tables } from "@/types/database";

/**
 * Comment-to-DM automations. Queries run as the signed-in admin (RLS). An
 * automation becomes active only after checkAutomation(), and database triggers
 * refuse unapproved links and conflicts again. Nothing here sends messages.
 */

const REEL_FIELDS =
  "id, caption, permalink, published_at, product_id, missing_since, is_comment_enabled";
const PRODUCT_FIELDS =
  "id, name, product_code, display_price, currency, price_last_verified_at, is_active, archived_at";
const LINK_FIELDS =
  "id, product_id, retailer, affiliate_url, allowed_channels, is_active, verification_status";
const WITH_RELATIONS = `*,
  reel:instagram_reels!automations_reel_id_fkey(${REEL_FIELDS}),
  product:products!automations_product_id_fkey(${PRODUCT_FIELDS}),
  link:affiliate_links!automations_affiliate_link_product_fkey(${LINK_FIELDS})` as const;

export type AutomationItem = Tables<"automations"> & {
  reel: AutomationReel | null;
  product: AutomationProduct;
  link: AutomationLink;
};
export type AutomationDetail = { automation: AutomationItem; check: AutomationCheck };
export type AutomationList = {
  rows: AutomationItem[];
  total: number;
  page: number;
  pageCount: number;
};
export type AutomationOptions = {
  reels: AutomationReel[];
  products: AutomationProduct[];
  links: AutomationLink[];
  active: ActiveAutomation[];
};

const FIX_FIELDS = "Please fix the highlighted fields.";
const MISSING = "This automation no longer exists.";
const fail = (error: string, fieldErrors?: Record<string, string[]>): ActionResult<never> => ({
  ok: false,
  error,
  fieldErrors,
});

function dbError(error: PostgrestError, fallback: string): ActionResult<never> {
  switch (error.code) {
    case "DK010":
      return fail(FIX_FIELDS, { affiliateLinkId: ["This link isn't approved for Instagram DM"] });
    case "DK011":
      return fail(FIX_FIELDS, {
        publicReplyTemplate: ["Links can't be posted in public comments"],
      });
    case "DK012":
      return fail(`“${error.details}” is active on this reel and reacts to the same comments.`);
    case "DK013":
      return fail(FIX_FIELDS, {
        privateReplyTemplate: ["Use {{affiliate_url}} instead of typing a link"],
      });
    case "DK014":
      return fail("This product is archived.");
    case "23503":
      return fail("The reel, product or link was removed meanwhile. Refresh the page.");
  }
  console.error(`[automations] ${fallback}`, error.message);
  return fail(fallback);
}

type Client = Awaited<ReturnType<typeof createClient>>;

async function loadActive(supabase: Client, reelId?: string): Promise<ActiveAutomation[]> {
  let query = supabase
    .from("automations")
    .select("id, name, reel_id, trigger_keywords, match_mode")
    .eq("is_enabled", true)
    .eq("trigger_type", "comment")
    .limit(1000);
  if (reelId) query = query.eq("reel_id", reelId);
  const { data, error } = await query;
  if (error) throw new Error("Could not load active automations.", { cause: error });
  return data;
}

async function checkItem(supabase: Client, item: AutomationItem): Promise<AutomationCheck> {
  const active = item.reel_id ? await loadActive(supabase, item.reel_id) : [];
  return checkAutomation(
    {
      keywords: item.trigger_keywords,
      matchMode: item.match_mode,
      publicReply: item.public_reply_template,
      privateReply: item.private_reply_template ?? "",
    },
    { ...item, others: active.filter((other) => other.id !== item.id) },
  );
}

const problems = (check: AutomationCheck) => check.errors.map((e) => `${e.message}.`).join(" ");

// -----------------------------------------------------------------------------
// Read
// -----------------------------------------------------------------------------
export async function listAutomations(params: AutomationListParams): Promise<AutomationList> {
  const supabase = await createClient();
  const from = (params.page - 1) * AUTOMATION_PAGE_SIZE;
  let query = supabase
    .from("automations")
    .select(WITH_RELATIONS, { count: "exact" })
    .eq("trigger_type", "comment")
    .order("created_at", { ascending: false })
    .order("id")
    .range(from, from + AUTOMATION_PAGE_SIZE - 1);
  if (params.q) query = query.ilike("name", `%${params.q.replace(/[\\%_]/g, "\\$&")}%`);
  if (params.reel) query = query.eq("reel_id", params.reel);
  if (params.status === "archived") query = query.not("archived_at", "is", null);
  else query = query.is("archived_at", null);
  if (params.status === "active") query = query.eq("is_enabled", true);
  if (params.status === "paused") query = query.eq("is_enabled", false);

  const { data, error, count } = await query;
  // Past the last page: show the first one.
  if (params.page > 1 && (error?.code === "PGRST103" || data?.length === 0)) {
    return listAutomations({ ...params, page: 1 });
  }
  if (error) throw new Error("Could not load automations.", { cause: error });
  const total = count ?? 0;
  return {
    rows: data,
    total,
    page: params.page,
    pageCount: Math.max(1, Math.ceil(total / AUTOMATION_PAGE_SIZE)),
  };
}

async function loadItem(supabase: Client, id: string): Promise<AutomationItem | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const { data, error } = await supabase
    .from("automations")
    .select(WITH_RELATIONS)
    .eq("id", id)
    .eq("trigger_type", "comment")
    .maybeSingle();
  if (error) throw new Error("Could not load the automation.", { cause: error });
  return data;
}

export async function getAutomation(id: string): Promise<AutomationDetail | null> {
  const supabase = await createClient();
  const automation = await loadItem(supabase, id);
  return automation ? { automation, check: await checkItem(supabase, automation) } : null;
}

/** Choices for the form. `current` is kept even if it couldn't be chosen today. */
export async function getAutomationOptions(
  current?: AutomationItem | null,
): Promise<AutomationOptions> {
  const supabase = await createClient();
  const [reels, products, links, active] = await Promise.all([
    supabase
      .from("instagram_reels")
      .select(`${REEL_FIELDS}, account:instagram_accounts!inner(is_active)`)
      .eq("account.is_active", true)
      .is("missing_since", null)
      .order("published_at", { ascending: false, nullsFirst: false })
      .limit(500),
    supabase
      .from("products")
      .select(PRODUCT_FIELDS)
      .is("archived_at", null)
      .order("name")
      .limit(1000),
    supabase
      .from("affiliate_links")
      .select(LINK_FIELDS)
      .order("created_at", { ascending: false })
      .limit(1000),
    loadActive(supabase),
  ]);
  if (reels.error || products.error || links.error) {
    throw new Error("Could not load the choices for automations.", {
      cause: reels.error ?? products.error ?? links.error,
    });
  }

  const withCurrent = <T extends { id: string }>(rows: T[], row: T | null | undefined) =>
    row && !rows.some((r) => r.id === row.id) ? [row, ...rows] : rows;
  return {
    reels: withCurrent<AutomationReel>(
      reels.data.map(({ account: _account, ...reel }) => reel),
      current?.reel,
    ),
    products: withCurrent<AutomationProduct>(products.data, current?.product),
    links: withCurrent<AutomationLink>(links.data, current?.link),
    active: active.filter((a) => a.id !== current?.id),
  };
}

/** One post, for a link from the Reels page. */
export async function getAutomationReel(id: string): Promise<AutomationReel | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("instagram_reels")
    .select(REEL_FIELDS)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error("Could not load the post.", { cause: error });
  return data;
}

// -----------------------------------------------------------------------------
// Write
// -----------------------------------------------------------------------------
export async function saveAutomation(
  id: string | null,
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const parsed = automationFormSchema.safeParse(input);
  if (!parsed.success) return fail(FIX_FIELDS, z.flattenError(parsed.error).fieldErrors);
  const values = parsed.data;
  const supabase = await createClient();

  const [reel, product, link] = await Promise.all([
    supabase.from("instagram_reels").select(REEL_FIELDS).eq("id", values.reelId).maybeSingle(),
    supabase.from("products").select(PRODUCT_FIELDS).eq("id", values.productId).maybeSingle(),
    supabase
      .from("affiliate_links")
      .select(LINK_FIELDS)
      .eq("id", values.affiliateLinkId)
      .maybeSingle(),
  ]);
  const loadError = reel.error ?? product.error ?? link.error;
  if (loadError) return dbError(loadError, "Could not check the automation. Try again.");
  if (!reel.data) return fail(FIX_FIELDS, { reelId: ["This post no longer exists"] });
  if (!product.data) return fail(FIX_FIELDS, { productId: ["This product no longer exists"] });
  if (link.data?.product_id !== product.data.id) {
    return fail(FIX_FIELDS, { affiliateLinkId: ["Choose one of this product's links"] });
  }

  const publicReply = values.publicReplyEnabled ? values.publicReplyTemplate : null;
  if (values.isActive) {
    const others = (await loadActive(supabase, values.reelId)).filter((a) => a.id !== id);
    const { errors } = checkAutomation(
      {
        keywords: values.keywords,
        matchMode: values.matchMode,
        publicReply,
        privateReply: values.privateReplyTemplate,
      },
      { reel: reel.data, product: product.data, link: link.data, others },
    );
    if (errors.length > 0) {
      const fieldErrors: Record<string, string[]> = {};
      for (const { field, message } of errors) (fieldErrors[field] ??= []).push(message);
      return fail("This automation can't be active yet. Fix the fields or pause it.", fieldErrors);
    }
  }

  const row = {
    name: values.name,
    reel_id: values.reelId,
    product_id: values.productId,
    affiliate_link_id: values.affiliateLinkId,
    trigger_keywords: values.keywords,
    match_mode: values.matchMode,
    public_reply_template: publicReply,
    private_reply_template: values.privateReplyTemplate,
    is_enabled: values.isActive,
  };
  const { data, error } = id
    ? await supabase
        .from("automations")
        .update(row)
        .eq("id", id)
        .is("archived_at", null)
        .select("id")
    : await supabase.from("automations").insert(row).select("id");
  if (error) return dbError(error, "Could not save the automation. Try again.");
  const saved = data[0];
  if (!saved) return fail("This automation was archived or no longer exists.");
  return { ok: true, data: saved, message: id ? "Automation saved." : "Automation created." };
}

export async function setAutomationActive(
  id: string,
  active: boolean,
): Promise<ActionResult<{ warnings: string[] }>> {
  const supabase = await createClient();
  let warnings: string[] = [];
  if (active) {
    const item = await loadItem(supabase, id);
    if (!item) return fail(MISSING);
    if (item.archived_at) return fail("Restore this automation first.");
    const check = await checkItem(supabase, item);
    if (check.errors.length > 0) return fail(`Can't resume yet. ${problems(check)}`);
    warnings = check.warnings;
  }
  const { data, error } = await supabase
    .from("automations")
    .update({ is_enabled: active })
    .eq("id", id)
    .select("id");
  if (error) return dbError(error, "Could not change the automation. Try again.");
  if (data.length === 0) return fail(MISSING);
  return {
    ok: true,
    data: { warnings },
    message: active ? "Automation active." : "Automation paused.",
  };
}

/** The copy starts paused: on the same reel it would conflict with the original. */
export async function duplicateAutomation(id: string): Promise<ActionResult<{ id: string }>> {
  const supabase = await createClient();
  const item = await loadItem(supabase, id);
  if (!item) return fail(MISSING);
  const { data, error } = await supabase
    .from("automations")
    .insert({
      name: `Copy of ${item.name}`.slice(0, 120).trim(),
      reel_id: item.reel_id,
      product_id: item.product_id,
      affiliate_link_id: item.affiliate_link_id,
      trigger_keywords: item.trigger_keywords,
      match_mode: item.match_mode,
      public_reply_template: item.public_reply_template,
      private_reply_template: item.private_reply_template,
      is_enabled: false,
    })
    .select("id")
    .single();
  if (error) return dbError(error, "Could not duplicate the automation. Try again.");
  return { ok: true, data, message: "Copy created. It's paused." };
}

export async function setAutomationArchived(id: string, archived: boolean): Promise<ActionResult> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("automations")
    .update({ is_enabled: false, archived_at: archived ? new Date().toISOString() : null })
    .eq("id", id)
    .select("id");
  if (error) return dbError(error, "Could not change the automation. Try again.");
  if (data.length === 0) return fail(MISSING);
  return {
    ok: true,
    data: undefined,
    message: archived ? "Automation archived." : "Automation restored. It's paused.",
  };
}
