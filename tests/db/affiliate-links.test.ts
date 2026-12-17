import { beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase } from "../support/pglite-supabase";

/** Channel confirmations, URL safety, and "never send on an unapproved channel". */
const ADMIN = "11111111-1111-4111-8111-111111111111";
const VIEWER = "22222222-2222-4222-8222-222222222222";
const CONFIRM = '{"confirmed": true}';

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>;
type LinkRow = {
  id: string;
  affiliate_url: string;
  allowed_channels: string[];
  channel_approvals: Record<string, { confirmed_at: string; confirmed_by: string }>;
  verification_status: string;
  last_verified_at: Date | null;
};
let t: TestDb;
let product: string;
let counter = 0;

const asAdmin = <T>(fn: () => Promise<T>) => t.as("authenticated", ADMIN, fn);

async function addLink(url?: string): Promise<LinkRow> {
  counter += 1;
  const affiliate = url ?? `https://ekaro.in/enkr-${counter}`;
  const [row] = await asAdmin(() =>
    t.rows<LinkRow>(
      `insert into public.affiliate_links (product_id, retailer, affiliate_network, original_url, affiliate_url)
       values ('${product}', 'amazon', 'earnkaro', 'https://www.amazon.in/dp/B0TEST', '${affiliate}') returning *`,
    ),
  );
  return row!;
}
const set = (id: string, sql: string) =>
  asAdmin(async () => {
    const result = await t.db.query<LinkRow>(
      `update public.affiliate_links set ${sql} where id = '${id}' returning *`,
    );
    return result.rows[0]!;
  });
const approve = (id: string, channel: string) =>
  set(id, `allowed_channels = '{${channel}}', channel_approvals = '{"${channel}": ${CONFIRM}}'`);

beforeAll(async () => {
  t = await createTestDatabase({ seed: true });
  await t.db.exec(`
    insert into auth.users (id, email) values ('${ADMIN}', 'admin@dealkhoj.test'), ('${VIEWER}', 'viewer@example.com');
    update public.profiles set role = 'admin' where id = '${ADMIN}';
  `);
  await t.switchPublicPageOn();
  product = (
    await t.rows<{ id: string }>(`select id from public.products where product_code = 'DEV-0003'`)
  )[0]!.id;
});

describe("promotion channels", () => {
  it("are all off by default", async () => {
    const link = await addLink();
    expect(link).toMatchObject({
      allowed_channels: [],
      channel_approvals: {},
      verification_status: "unverified",
    });
  });

  it("can't be enabled without a confirmation", async () => {
    const link = await addLink();
    await expect(set(link.id, `allowed_channels = '{telegram}'`)).rejects.toThrow(
      /affiliate_links_channels_approved/,
    );
    await expect(
      set(
        link.id,
        `allowed_channels = '{telegram}', channel_approvals = '{"telegram": {"confirmed_by": "${ADMIN}"}}'`,
      ),
    ).rejects.toThrow(/affiliate_links_channels_approved/);
  });

  it("record who confirmed and keep that on later edits", async () => {
    const link = await addLink();
    const approved = await approve(link.id, "telegram");
    expect(approved.channel_approvals.telegram!.confirmed_by).toBe(ADMIN);
    const edited = await set(link.id, `notes = 'hello'`);
    expect(edited.channel_approvals).toEqual(approved.channel_approvals);
  });

  it("need a new confirmation after being switched off", async () => {
    const link = await addLink();
    await approve(link.id, "whatsapp");
    expect((await set(link.id, `allowed_channels = '{}'`)).channel_approvals).toEqual({});
    await expect(set(link.id, `allowed_channels = '{whatsapp}'`)).rejects.toThrow(
      /channels_approved/,
    );
  });

  it("need a new confirmation when the program changes", async () => {
    const link = await addLink();
    await approve(link.id, "telegram");
    await expect(set(link.id, `affiliate_network = 'amazon_associates'`)).rejects.toThrow(
      /channels_approved/,
    );
  });
});

describe("links", () => {
  it.each([
    "javascript:alert(1)",
    "data:text/html,x",
    "http://amzn.to/x",
    "https://amazon.in@evil.example/x",
    "https://amzn.to/a b",
  ])("reject %s", async (url) => {
    await expect(addLink(url)).rejects.toThrow(/affiliate_links_/);
  });

  it("are stored exactly as entered, tracking parameters included", async () => {
    const url = "https://www.amazon.in/dp/B0TEST?tag=deal-21&ref_=a%2Fb&psc=1&&x=#frag";
    expect((await addLink(url)).affiliate_url).toBe(url);
  });

  it("lose their verification when the URL changes", async () => {
    const link = await addLink();
    await set(link.id, `verification_status = 'verified', last_verified_at = now()`);
    const changed = await set(link.id, `affiliate_url = 'https://ekaro.in/changed'`);
    expect(changed).toMatchObject({ verification_status: "unverified", last_verified_at: null });
  });

  it("older http links can still be deactivated", async () => {
    const link = await addLink();
    await t.db.exec(`
      alter table public.affiliate_links disable trigger guard_affiliate_link;
      update public.affiliate_links set affiliate_url = 'http://old.example/x' where id = '${link.id}';
      alter table public.affiliate_links enable trigger guard_affiliate_link;
    `);
    await expect(set(link.id, "is_active = false")).resolves.toBeDefined();
  });

  it("several retailers can be attached to one product", async () => {
    const rows = await asAdmin(() =>
      t.rows<{ retailer: string }>(
        `select * from public.search_affiliate_links(p_query => 'DEV-0001')`,
      ),
    );
    expect(rows.map((r) => r.retailer).sort()).toEqual(["amazon", "flipkart"]);
  });
});

describe("public catalogue", () => {
  const links = async () =>
    (
      await t.as("anon", null, () =>
        t.rows<{ links: { url: string }[] }>(
          `select links from public.get_published_product('DEV-0003')`,
        ),
      )
    )[0]!.links.map((l) => l.url);

  it("shows a link only while approved, active and not broken", async () => {
    const link = await addLink();
    await approve(link.id, "telegram");
    expect(await links()).not.toContain(link.affiliate_url);
    await approve(link.id, "public_page");
    expect(await links()).toContain(link.affiliate_url);
    await set(link.id, "is_active = false");
    expect(await links()).not.toContain(link.affiliate_url);
    await set(
      link.id,
      "is_active = true, verification_status = 'broken', last_verified_at = now()",
    );
    expect(await links()).not.toContain(link.affiliate_url);
  });
});

describe("automations and the send queue", () => {
  const addAutomation = (linkId: string, publicReply = "null", enabled = true) =>
    asAdmin(() =>
      t.rows<{ id: string }>(
        `insert into public.automations (name, product_id, affiliate_link_id, trigger_keywords,
           public_reply_template, private_reply_template, is_enabled)
         values ('a', '${product}', '${linkId}', '{link}', ${publicReply}, 'Here: {{link}}', ${enabled}) returning id`,
      ),
    );
  const enqueue = (automation: string | null, key: string, text: string, type = "private_reply") =>
    t.db.exec(
      `insert into public.message_queue (instagram_account_id, automation_id, message_type, comment_id, payload, idempotency_key)
       select id, ${automation ? `'${automation}'` : "null"}, '${type}', '${key}', jsonb_build_object('text', '${text}'), '${key}' from public.instagram_accounts limit 1`,
    );
  const claim = () =>
    t.as("service_role", null, () =>
      t.rows<{ idempotency_key: string }>(`select * from public.claim_message_jobs(100)`),
    );
  const status = async (key: string) =>
    (
      await t.rows<{ status: string }>(
        `select status from public.message_queue where idempotency_key = '${key}'`,
      )
    )[0]!.status;

  beforeAll(() =>
    t.db.exec(`update public.instagram_accounts set is_active = true;
      alter table public.settings disable trigger guard_automations_setting;
      update public.settings set value = 'true' where key = 'automations.enabled';
      alter table public.settings enable trigger guard_automations_setting;`),
  );

  it("can't be enabled until Instagram DM is approved", async () => {
    const link = await addLink();
    await expect(addAutomation(link.id)).rejects.toMatchObject({ code: "DK010" });
    await expect(addAutomation(link.id, "null", false)).resolves.toHaveLength(1);
    await approve(link.id, "instagram_dm");
    await expect(addAutomation(link.id)).resolves.toHaveLength(1);
  });

  it("can't post the link in a public comment", async () => {
    const link = await addLink();
    await approve(link.id, "instagram_dm");
    await expect(addAutomation(link.id, "'See {{ link }}'")).rejects.toMatchObject({
      code: "DK011",
    });
  });

  it("cancels queued replies when approval is withdrawn, and sends approved ones", async () => {
    const approved = await addLink();
    const withdrawn = await addLink();
    await approve(approved.id, "instagram_dm");
    await approve(withdrawn.id, "instagram_dm");
    const [a] = await addAutomation(approved.id);
    const [b] = await addAutomation(withdrawn.id);
    await enqueue(a!.id, "ok", "hi");
    await enqueue(b!.id, "blocked", "hi");
    await set(withdrawn.id, `allowed_channels = '{}'`);

    expect((await claim()).map((j) => j.idempotency_key)).toEqual(["ok"]);
    expect(await status("blocked")).toBe("cancelled");
  });

  it("catches raw links in jobs without an automation, and in comments", async () => {
    const off = await addLink("https://ekaro.in/raw-off");
    const on = await addLink("https://ekaro.in/raw-on");
    await approve(on.id, "instagram_dm");
    await enqueue(null, "raw-off", `see ${off.affiliate_url}`, "private_reply");
    await enqueue(null, "raw-on", `see ${on.affiliate_url}`, "private_reply");
    await enqueue(null, "raw-comment", `see ${on.affiliate_url}`, "comment_reply");
    expect((await claim()).map((j) => j.idempotency_key)).toEqual(["raw-on"]);
    expect(await status("raw-off")).toBe("cancelled");
    expect(await status("raw-comment")).toBe("cancelled");
  });
});

describe("search_affiliate_links", () => {
  it("filters, and treats % literally", async () => {
    const count = async (args: string) =>
      (await asAdmin(() => t.rows(`select * from public.search_affiliate_links(${args})`))).length;
    expect(await count(`p_query => 'DEV-0002', p_retailer => 'amazon'`)).toBe(1);
    expect(await count(`p_query => 'DEV-0002', p_retailer => 'flipkart'`)).toBe(0);
    expect(await count(`p_query => 'DEV-0001', p_channel => 'instagram_dm'`)).toBe(1);
    expect(await count(`p_query => 'DEV-0001', p_network => 'earnkaro'`)).toBe(1);
    expect(await count(`p_query => 'DEV-0001', p_is_active => false`)).toBe(0);
    expect(await count(`p_query => 'DEV-0001', p_verification => 'verified'`)).toBe(0);
    expect(await count(`p_query => '%%%'`)).toBe(0);
  });

  it("is admin-only", async () => {
    expect(
      await t.as("authenticated", VIEWER, () =>
        t.rows(`select * from public.search_affiliate_links()`),
      ),
    ).toEqual([]);
    await t.as("anon", null, () =>
      expect(t.db.query(`select * from public.search_affiliate_links()`)).rejects.toThrow(
        /permission denied/,
      ),
    );
  });
});

describe("related product functions", () => {
  it("duplicated links start with every channel off", async () => {
    const [row] = await asAdmin(() =>
      t.rows<{ id: string }>(
        `select public.duplicate_product(id) as id from public.products where product_code = 'DEV-0001'`,
      ),
    );
    const copies = await t.rows<LinkRow>(
      `select * from public.affiliate_links where product_id = '${row!.id}'`,
    );
    expect(copies).toHaveLength(2);
    expect(copies.every((l) => l.allowed_channels.length === 0)).toBe(true);
  });

  it("an older price without a check date no longer blocks archiving", async () => {
    await t.db.exec(`
      alter table public.products disable trigger guard_product_price;
      insert into public.products (product_code, name, slug, display_price) values ('OLD-1', 'Old', 'old-1', 5);
      alter table public.products enable trigger guard_product_price;
    `);
    await asAdmin(async () => {
      await t.db.query(
        `select public.archive_product(id) from public.products where slug = 'old-1'`,
      );
      await expect(
        t.db.query(`update public.products set display_price = 6 where slug = 'old-1'`),
      ).rejects.toThrow(/products_price_verified_when_priced/);
    });
  });
});
