import { beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase } from "../support/pglite-supabase";

const ADMIN = "11111111-1111-4111-8111-111111111111";
const VIEWER = "22222222-2222-4222-8222-222222222222";
const ACCOUNT = "17841400000000001";
const TOKEN = "IGAA-0123456789-0123456789";
const ALL =
  "{instagram_business_basic,instagram_business_manage_comments,instagram_business_manage_messages}";
const hash = (c: string) => c.repeat(64);

let t: Awaited<ReturnType<typeof createTestDatabase>>;
const service = <T>(sql: string) => t.as("service_role", null, () => t.rows<T>(sql));
const admin = <T>(sql: string) => t.as("authenticated", ADMIN, () => t.rows<T>(sql));
const connect = (id = ACCOUNT, permissions = ALL) =>
  service(
    `select public.save_instagram_connection('${id}', 'dealkhoj', 'DealKhoj', null, 'BUSINESS',
     '${permissions}', '${TOKEN}', now() + interval '60 days')`,
  );
let counter = 0;
async function addEvent(extra: { status?: string; received?: string } = {}) {
  counter += 1;
  const [row] = await service<{ id: string }>(
    `insert into public.webhook_events
       (field, instagram_account_id, ig_entry_id, dedupe_key, payload, signature_valid, status, received_at)
     select 'comments', id, ig_user_id, 'comment:${counter}', '{"value": {"id": "c${counter}"}}', true,
       '${extra.status ?? "received"}', ${extra.received ?? "now()"}
     from public.instagram_accounts where ig_user_id = '${ACCOUNT}' returning id`,
  );
  return row!.id;
}
const claim = async (eventId: string, text = "Test") =>
  (
    await service<{ id: string | null }>(
      `select public.claim_instagram_test_reply('${eventId}', '${ADMIN}', '${text}') as id`,
    )
  )[0]!.id;
const enable = () =>
  admin(
    `update public.settings set value = 'true' where key = 'automations.enabled' returning key`,
  );

beforeAll(async () => {
  t = await createTestDatabase({ seed: true });
  await t.db.exec(`
    insert into auth.users (id, email) values ('${ADMIN}', 'admin@dealkhoj.test'), ('${VIEWER}', 'v@example.com');
    update public.profiles set role = 'admin' where id = '${ADMIN}';
  `);
  await connect();
});

it("keeps every function and the token away from the admin and visitors", async () => {
  const calls = [
    `select public.create_instagram_oauth_state('${hash("a")}', '${ADMIN}')`,
    `select public.consume_instagram_oauth_state('${hash("a")}')`,
    `select public.save_instagram_connection('1','a',null,null,'BUSINESS','{}','${TOKEN}',now())`,
    `select public.save_instagram_token('${ADMIN}', '${TOKEN}', now())`,
    `select public.record_instagram_health('${ADMIN}', 'ok')`,
    `select public.record_instagram_permission_error('${ADMIN}', null)`,
    `select public.disconnect_instagram()`,
    `select * from vault.decrypted_secrets`,
    `update public.instagram_accounts set health = 'ok'`,
    `select * from public.get_instagram_connection()`,
    `select public.claim_instagram_test_reply('${ADMIN}', '${ADMIN}', 'x')`,
    `select public.finish_instagram_test_reply('${ADMIN}', 'sent', '1', '1')`,
    `select * from private.instagram_tokens`,
    `select * from private.instagram_oauth_states`,
  ];
  for (const sql of calls) {
    await expect(admin(sql)).rejects.toThrow(/permission denied/);
    await expect(t.as("anon", null, () => t.rows(sql))).rejects.toThrow(/permission denied/);
  }
});

describe("OAuth state", () => {
  const create = (c: string, user: string) =>
    service(`select public.create_instagram_oauth_state('${hash(c)}', '${user}')`);
  const consume = async (c: string) =>
    (await service(`select * from public.consume_instagram_oauth_state('${hash(c)}')`)).length ===
    1;

  it("works once, before it expires, for an admin", async () => {
    await create("b", ADMIN);
    expect(await consume("b")).toBe(true);
    expect(await consume("b")).toBe(false);
    expect(await consume("c")).toBe(false);

    await create("d", VIEWER);
    expect(await consume("d")).toBe(false);

    await create("e", ADMIN);
    await t.db.exec(
      `update private.instagram_oauth_states set expires_at = now() - interval '1 s'`,
    );
    expect(await consume("e")).toBe(false);
  });
});

describe("test replies", () => {
  it("are claimed once per comment, and retried only after a refusal", async () => {
    const eventId = await addEvent();
    const first = await claim(eventId);
    expect(first).toEqual(expect.any(String));
    expect(await claim(eventId)).toBeNull();

    await service(
      `select public.finish_instagram_test_reply('${first}', 'failed', null, null, 'No permission')`,
    );
    expect(await claim(eventId)).toBe(first);

    await service(
      `select public.finish_instagram_test_reply('${first}', 'unknown', null, null, 'Timeout')`,
    );
    expect(await claim(eventId)).toBeNull();
    await expect(
      service(`select public.finish_instagram_test_reply('${first}', 'sent', '1', 'm')`),
    ).rejects.toThrow(/not being sent/);
  });

  it("need a recent, unhandled event, and can't contain a link", async () => {
    expect(await claim(await addEvent({ status: "ignored" }))).toBeNull();
    expect(await claim(await addEvent({ received: "now() - interval '8 days'" }))).toBeNull();
    const eventId = await addEvent();
    await expect(claim(eventId, "Buy https://amzn.to/x")).rejects.toThrow(/no_links/);
    await expect(claim(eventId, "Buy {{link}}")).rejects.toThrow(/no_links/);
  });
});

describe("automation switch", () => {
  it("stays off until connection, subscription and a sent reply all exist", async () => {
    await expect(enable()).rejects.toThrow(/proof of concept/);
    await service(`update public.instagram_accounts set webhook_subscribed_at = now()
      where ig_user_id = '${ACCOUNT}'`);
    await expect(enable()).rejects.toThrow(/proof of concept/);

    const reply = await claim(await addEvent());
    await service(`select public.finish_instagram_test_reply('${reply}', 'sent', '999', 'mid.1')`);
    expect(await enable()).toHaveLength(1);
    const logs = await admin(
      `select 1 from public.message_logs where ig_object_id = 'mid.1' and status = 'sent'`,
    );
    expect(logs).toHaveLength(1);
    expect(
      await admin(`select status from public.webhook_events where reason_code = 'test_reply_sent'`),
    ).toEqual([{ status: "processed" }]);
  });

  it("needs a new subscription and all permissions after reconnecting", async () => {
    await admin(`update public.settings set value = 'false' where key = 'automations.enabled'`);
    await connect();
    await expect(enable()).rejects.toThrow(/proof of concept/);
    await connect(ACCOUNT, "{instagram_business_basic}");
    await service(`update public.instagram_accounts set webhook_subscribed_at = now()
      where ig_user_id = '${ACCOUNT}'`);
    await expect(enable()).rejects.toThrow(/proof of concept/);
  });
});

it("keeps one connected account and deletes the previous token", async () => {
  await connect("17841400000000002");
  expect(await service(`select ig_user_id from public.get_instagram_connection()`)).toEqual([
    { ig_user_id: "17841400000000002" },
  ]);
  expect(await t.rows(`select 1 from private.instagram_tokens`)).toHaveLength(1);
  expect(await t.rows(`select 1 from vault.secrets`)).toHaveLength(1);
});
