import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { PUNCTUATION, normalizeKeyword, sharedTriggers } from "@/lib/utils/keywords";

import { createTestDatabase } from "../support/pglite-supabase";

/** Rules for active automations, and that SQL and TypeScript match alike. */
const ADMIN = "11111111-1111-4111-8111-111111111111";
let t: Awaited<ReturnType<typeof createTestDatabase>>;
let reels: string[];
let product: string;
let link: string;

const admin = <T = { id: string }>(sql: string) =>
  t.as("authenticated", ADMIN, () => t.rows<T>(sql));
const quote = (text: string) => `'${text.replaceAll("'", "''")}'`;
type Options = {
  mode?: string;
  reel?: string;
  enabled?: boolean;
  dm?: string;
  comment?: string;
};
const add = async (keywords: string[], o: Options = {}) =>
  (
    await admin(
      `insert into public.automations (name, reel_id, product_id, affiliate_link_id, trigger_keywords,
         match_mode, public_reply_template, private_reply_template, is_enabled)
       values ('a', '${o.reel ?? reels[0]}', '${product}', '${link}',
         array[${keywords.map(quote).join(",")}], '${o.mode ?? "contains_word"}',
         ${o.comment ? quote(o.comment) : "null"}, ${quote(o.dm ?? "{{affiliate_url}}")},
         ${o.enabled ?? true}) returning id`,
    )
  )[0]!.id;

beforeAll(async () => {
  t = await createTestDatabase({ seed: true });
  await t.db.exec(`
    insert into auth.users (id, email) values ('${ADMIN}', 'admin@dealkhoj.test');
    update public.profiles set role = 'admin' where id = '${ADMIN}';
    update public.affiliate_links set channel_approvals = '{"instagram_dm": {"confirmed": true}}',
      allowed_channels = '{instagram_dm}';
    insert into public.instagram_reels (instagram_account_id, ig_media_id, media_type)
      select id, x, 'VIDEO' from public.instagram_accounts, unnest('{501,502}'::text[]) x;`);
  reels = (
    await t.rows<{ id: string }>(
      `select id from public.instagram_reels where ig_media_id in ('501', '502') order by ig_media_id`,
    )
  ).map((r) => r.id);
  const [row] = await t.rows<{ id: string; product_id: string }>(
    `select id, product_id from public.affiliate_links limit 1`,
  );
  link = row!.id;
  product = row!.product_id;
});
beforeEach(async () => {
  await t.db.exec(`delete from public.automations;
    update public.products set archived_at = null`);
});

it("normalises like the app", async () => {
  for (const text of [
    "  LINK!!! ",
    "What\u2019s the Price?",
    "what's",
    "#link,please...now",
    "e-mail_me",
    "लिंक भेजो।",
    "₹499 + gst",
    "🔥 link ❤️",
    "ＬＩＮＫ\u00a0now",
    "a\u200bb",
    "---",
    `x${[...PUNCTUATION].join("x")}x`,
  ]) {
    const [row] = await t.rows<{ n: string }>(
      `select private.normalize_match_text(${quote(text)}) as n`,
    );
    expect(row!.n).toBe(normalizeKeyword(text));
  }
});

describe("conflicts", () => {
  it("agree with the app for every pair of modes", async () => {
    const modes = ["exact", "contains", "contains_word"] as const;
    const pairs = [
      [["link"], ["LINK!"]],
      [["link"], ["price"]],
      [["link"], ["send link"]],
      [["link"], ["links"]],
      [
        ["link", "buy"],
        ["price", "Buy"],
      ],
    ] as const;
    for (const [first, second] of pairs) {
      for (const a of modes) {
        for (const b of modes) {
          await t.db.exec(`delete from public.automations`);
          await add([...first], { mode: a });
          const conflict = sharedTriggers(
            { keywords: first, mode: a },
            { keywords: second, mode: b },
          ).length;
          const second_ = add([...second], { mode: b });
          if (conflict) await expect(second_).rejects.toMatchObject({ code: "DK012", detail: "a" });
          else await expect(second_).resolves.toBeDefined();
        }
      }
    }
  });

  it("don't apply to other posts or paused automations, until they're resumed", async () => {
    await add(["link"]);
    await add(["link"], { reel: reels[1] });
    const paused = await add(["link"], { enabled: false });
    await expect(
      admin(`update public.automations set is_enabled = true where id = '${paused}'`),
    ).rejects.toMatchObject({ code: "DK012" });
    await expect(
      admin(`update public.automations set reel_id = '${reels[0]}' where reel_id = '${reels[1]}'`),
    ).rejects.toMatchObject({ code: "DK012" });
  });
});

describe("activation", () => {
  it("refuses links outside the approved variable", async () => {
    await expect(add(["a"], { comment: "See {{ affiliate_url }}" })).rejects.toMatchObject({
      code: "DK011",
    });
    await expect(add(["a"], { comment: "www.shop.test" })).rejects.toMatchObject({ code: "DK011" });
    await expect(add(["a"], { dm: "https://shop.test/x" })).rejects.toMatchObject({
      code: "DK013",
    });
    await expect(add(["a"], { dm: "https://shop.test/x", enabled: false })).resolves.toBeDefined();
  });

  it("refuses an archived product", async () => {
    const id = await add(["a"], { enabled: false });
    await t.db.exec(`update public.products set is_published = false, is_active = false,
      archived_at = now() where id = '${product}'`);
    await expect(
      admin(`update public.automations set is_enabled = true where id = '${id}'`),
    ).rejects.toMatchObject({ code: "DK014" });
  });

  it("never applies to an archived automation, which the Reels page stops counting", async () => {
    const id = await add(["a"]);
    const counts = () =>
      admin<{ total_automations: number }>(
        `select total_automations from public.search_instagram_media() where id = '${reels[0]}'`,
      );
    expect(await counts()).toEqual([{ total_automations: 1 }]);
    await expect(
      admin(`update public.automations set archived_at = now() where id = '${id}'`),
    ).rejects.toThrow(/archived_not_enabled/);
    await admin(
      `update public.automations set archived_at = now(), is_enabled = false where id = '${id}'`,
    );
    expect(await counts()).toEqual([{ total_automations: 0 }]);
  });
});
