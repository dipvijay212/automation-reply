import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestDatabase } from "../support/pglite-supabase";

/** Which posts the comment poller reads. */
const ADMIN = "11111111-1111-4111-8111-111111111111";
let t: Awaited<ReturnType<typeof createTestDatabase>>;
let acc: string;
let product: string;
let link: string;

const service = <T = Record<string, unknown>>(sql: string) =>
  t.as("service_role", null, () => t.rows<T>(sql));
const polled = async () =>
  (
    await service<{ ig_media_id: string }>(`select * from public.list_comment_poll_media('${acc}')`)
  ).map((r) => r.ig_media_id);
const reelId = async (media: string) =>
  (
    await t.rows<{ id: string }>(
      `select id from public.instagram_reels where ig_media_id = '${media}'`,
    )
  )[0]!.id;
const automate = async (media: string | null, enabled = true) =>
  t.as("authenticated", ADMIN, async () =>
    t.rows(
      `insert into public.automations (name, reel_id, product_id, affiliate_link_id, trigger_keywords,
         match_mode, private_reply_template, is_enabled)
       values ('a', ${media ? `'${await reelId(media)}'` : "null"}, '${product}', '${link}',
         array['link'], 'contains_word', '{{affiliate_url}}', ${enabled})`,
    ),
  );

beforeAll(async () => {
  t = await createTestDatabase({ seed: true });
  await t.db.exec(`
    insert into auth.users (id, email) values ('${ADMIN}', 'admin@dealkhoj.test');
    update public.profiles set role = 'admin' where id = '${ADMIN}';
    update public.affiliate_links set channel_approvals = '{"instagram_dm": {"confirmed": true}}',
      allowed_channels = '{instagram_dm}';`);
  acc = (await t.rows<{ id: string }>(`select id from public.instagram_accounts limit 1`))[0]!.id;
  // 900 is the oldest post, 911 the newest; 912 is gone and 913 has comments off.
  await t.db.exec(`
    delete from public.automations;
    delete from public.instagram_reels;
    insert into public.instagram_reels
      (instagram_account_id, ig_media_id, media_type, published_at, missing_since, is_comment_enabled)
    select '${acc}', (900 + n)::text, 'VIDEO', timestamptz '2026-12-01' + n * interval '1 day',
      case when n = 12 then now() end, n <> 13
    from generate_series(0, 13) n;`);
  const [row] = await t.rows<{ id: string; product_id: string }>(
    `select id, product_id from public.affiliate_links limit 1`,
  );
  link = row!.id;
  product = row!.product_id;
});

beforeEach(async () => {
  await t.db.exec(`delete from public.automations`);
});

describe("list_comment_poll_media", () => {
  it("reads the 5 newest posts that can take comments", async () => {
    expect(await polled()).toEqual(["911", "910", "909", "908", "907"]);
  });

  it("puts posts with enabled comment automations first", async () => {
    await automate("900");
    await automate("901", false);
    expect(await polled()).toEqual(["900", "911", "910", "909", "908", "907"]);
  });

  it("reads 10 posts when an automation applies to every post", async () => {
    await automate(null);
    expect(await polled()).toHaveLength(10);
  });

  it("is only for the service role, and the Cron job only for the owner", async () => {
    await expect(
      t.as("authenticated", ADMIN, () =>
        t.rows(`select * from public.list_comment_poll_media('${acc}')`),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(service(`select private.run_comment_poll()`)).rejects.toThrow(/permission denied/);
  });
});
