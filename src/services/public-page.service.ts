import "server-only";

import { z } from "zod";

import { SETTING_KEYS } from "@/lib/constants/domain";
import { createClient } from "@/lib/supabase/server";
import {
  contactEmailSchema,
  programKey,
  publicProgramSchema,
  type PublicProgram,
} from "@/lib/validations/shop";
import type { ActionResult } from "@/types/action";

/** Admin side of the public product page. Runs as the signed-in admin (RLS). */

export type PublicPageSettings = {
  enabled: boolean;
  contactEmail: string;
  /** The admin's choice. Clicks are counted only while the page is on too. */
  clicksEnabled: boolean;
  publishedProducts: number;
  productsWithoutLink: number;
  programs: PublicProgram[];
};

const fail = (error: string, fieldErrors?: Record<string, string[]>): ActionResult<never> => ({
  ok: false,
  error,
  fieldErrors,
});

export async function getPublicPageSettings(): Promise<PublicPageSettings> {
  const supabase = await createClient();
  const [settings, overview] = await Promise.all([
    supabase
      .from("settings")
      .select("key, value")
      .in("key", [
        SETTING_KEYS.publicPageEnabled,
        SETTING_KEYS.publicPageContactEmail,
        SETTING_KEYS.clicksEnabled,
      ]),
    supabase.rpc("public_page_overview"),
  ]);
  const error = settings.error ?? overview.error;
  if (error) throw new Error("Could not load the public page settings.", { cause: error });

  const value = (key: string) => settings.data?.find((row) => row.key === key)?.value;
  const email = value(SETTING_KEYS.publicPageContactEmail);
  const row = overview.data?.[0];
  return {
    enabled: value(SETTING_KEYS.publicPageEnabled) === true,
    contactEmail: typeof email === "string" ? email : "",
    clicksEnabled: value(SETTING_KEYS.clicksEnabled) === true,
    publishedProducts: row?.published_products ?? 0,
    productsWithoutLink: row?.products_without_link ?? 0,
    programs: z.array(publicProgramSchema).parse(row?.programs ?? []),
  };
}

async function saveSetting(key: string, value: string | boolean) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("settings")
    .update({ value })
    .eq("key", key)
    .select("key");
  if (!error && data.length > 0) return null;
  if (error?.code === "DK040") {
    return fail("No published product has an affiliate link approved for the public product page.");
  }
  if (error?.code === "DK041") return fail("Add a contact email first.");
  if (error) console.error("[public-page]", error.message);
  return fail("Could not save the setting. Try again.");
}

/** True when the admin confirmed exactly the programs whose links are shown now. */
async function allConfirmed(confirmedPrograms: string[]): Promise<boolean> {
  const { programs } = await getPublicPageSettings();
  return programs.every((program) => confirmedPrograms.includes(programKey(program)));
}

/** Switching on needs a confirmation per program. Switching off never does. */
export async function setPublicPageEnabled(
  enabled: boolean,
  confirmedPrograms: string[],
): Promise<ActionResult> {
  if (enabled && !(await allConfirmed(confirmedPrograms))) {
    return fail("Confirm that every listed affiliate program permits this page.");
  }
  return (
    (await saveSetting(SETTING_KEYS.publicPageEnabled, enabled)) ?? {
      ok: true,
      data: undefined,
      message: enabled ? "The public page is on." : "The public page is off.",
    }
  );
}

/** Same rule: every program must permit counting clicks on its links. */
export async function setClicksEnabled(
  enabled: boolean,
  confirmedPrograms: string[],
): Promise<ActionResult> {
  if (enabled && !(await allConfirmed(confirmedPrograms))) {
    return fail("Confirm that every listed affiliate program permits counting clicks.");
  }
  return (
    (await saveSetting(SETTING_KEYS.clicksEnabled, enabled)) ?? {
      ok: true,
      data: undefined,
      message: enabled ? "Click counting is on." : "Click counting is off.",
    }
  );
}

export async function savePublicPageContact(input: unknown): Promise<ActionResult> {
  const parsed = contactEmailSchema.safeParse(input);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? "Enter a valid email address";
    return fail(message, { contactEmail: [message] });
  }
  return (
    (await saveSetting(SETTING_KEYS.publicPageContactEmail, parsed.data)) ?? {
      ok: true,
      data: undefined,
      message: "Contact email saved.",
    }
  );
}
