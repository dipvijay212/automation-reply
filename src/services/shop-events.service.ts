import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { shopEventSchema } from "@/lib/validations/analytics";
import { parseProductCode } from "@/lib/validations/shop";

/**
 * Adds one to a counter per product and hour. The database checks again that
 * counting is on and the product is public (public.record_shop_event).
 */
export async function recordShopEvent(input: unknown): Promise<boolean> {
  const parsed = shopEventSchema.safeParse(input);
  const code = parsed.success ? parseProductCode(parsed.data.code) : null;
  if (!parsed.success || !code) return false;
  const { error } = await createAdminClient().rpc("record_shop_event", {
    p_code: code,
    p_event: parsed.data.event,
  });
  if (error) throw new Error(`Could not count a shop event: ${error.message}`);
  return true;
}
