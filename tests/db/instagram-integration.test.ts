import { beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase } from "../support/pglite-supabase";

/** Token storage, refresh and disconnect. Vault here is a stand-in without encryption. */
const ADMIN = "11111111-1111-4111-8111-111111111111";
const ACCOUNT = "17841400000000001";
const token = (n: number) => `IGAA-token-number-${n}-0123456789`;
const ALL = "{instagram_basic,instagram_manage_comments,instagram_manage_messages}";

type Connection = {
  connection_id: string;
  access_token: string;
  ig_user_id: string;
  health: string;
};
let t: Awaited<ReturnType<typeof createTestDatabase>>;
const service = <T>(sql: string) => t.as("service_role", null, () => t.rows<T>(sql));
const current = async () =>
  (await service<Connection>(`select * from public.get_instagram_connection()`))[0];
const connect = (n: number, id = ACCOUNT, expiresSql = "now() + interval '60 days'") =>
  service(
    `select public.save_instagram_connection('${id}', 'dealkhoj', 'DealKhoj', null, null,
     '${ALL}', '${token(n)}', ${expiresSql})`,
  );
const account = async () =>
  (
    await t.as("authenticated", ADMIN, () =>
      t.rows<Record<string, unknown>>(
        `select * from public.instagram_accounts where ig_user_id = '${ACCOUNT}'`,
      ),
    )
  )[0]!;

beforeAll(async () => {
  t = await createTestDatabase({ seed: true });
  await t.db.exec(`
    insert into auth.users (id, email) values ('${ADMIN}', 'admin@dealkhoj.test');
    update public.profiles set role = 'admin' where id = '${ADMIN}';
  `);
});

describe("token storage", () => {
  it("keeps the token in Vault only, replacing it on reconnect", async () => {
    await connect(1);
    const first = (await current())!;
    expect(first).toMatchObject({ access_token: token(1), ig_user_id: ACCOUNT });

    await connect(2);
    const second = (await current())!;
    expect(second.access_token).toBe(token(2));
    expect(second.connection_id).not.toBe(first.connection_id);
    expect(await t.rows(`select 1 from vault.secrets`)).toHaveLength(1);

    const elsewhere = await t.rows(
      `select to_jsonb(a)::text as row from public.instagram_accounts a
       union all select to_jsonb(l)::text from public.audit_logs l
       union all select to_jsonb(i)::text from private.instagram_tokens i`,
    );
    expect(JSON.stringify(elsewhere)).not.toContain("IGAA-token");

    await connect(9, ACCOUNT, "null::timestamptz");
    expect(
      await t.rows<{ token_type: string; expires_at: Date | null }>(
        `select token_type, expires_at from private.instagram_tokens`,
      ),
    ).toEqual([{ token_type: "system_user", expires_at: null }]);
    await connect(2);
  });

  it("is out of reach even for the service role, except through the functions", async () => {
    await expect(service(`select * from private.instagram_tokens`)).rejects.toThrow(
      /permission denied/,
    );
  });
});

describe("health and refresh", () => {
  it("ignores results of a connection that was replaced meanwhile", async () => {
    const old = (await current())!.connection_id;
    await connect(3);
    await service(`select public.record_instagram_health('${old}', 'token_invalid', 'late')`);
    await service(`select public.record_instagram_permission_error('${old}', 'late')`);
    const [saved] = await service<{ ok: boolean }>(
      `select public.save_instagram_token('${old}', '${token(99)}', now()) as ok`,
    );
    expect(saved!.ok).toBe(false);
    expect(await current()).toMatchObject({ access_token: token(3), health: "ok" });
    expect(await account()).toMatchObject({ health: "ok", permission_error: null });
  });

  it("stores refreshed tokens, profile changes and failures", async () => {
    const id = (await current())!.connection_id;
    await service(
      `select public.save_instagram_token('${id}', '${token(4)}', '2030-01-01T00:00:00Z')`,
    );
    expect((await current())!.access_token).toBe(token(4));
    expect(await account()).toMatchObject({ token_expires_at: new Date("2030-01-01T00:00:00Z") });

    await service(
      `select public.record_instagram_health('${id}', 'ok', null, 'new.name', 'New', 'https://x.test/a.jpg', 'MEDIA_CREATOR')`,
    );
    await service(`select public.record_instagram_health('${id}', 'unreachable', 'No answer')`);
    expect(await account()).toMatchObject({
      username: "new.name",
      account_type: "MEDIA_CREATOR",
      profile_picture_url: "https://x.test/a.jpg",
      health: "unreachable",
      health_error: "No answer",
    });
  });
});

it("ties a login to the connected account, and only the latest login works", async () => {
  const start = (c: string) =>
    service(`select public.create_instagram_oauth_state('${c.repeat(64)}', '${ADMIN}')`);
  const finish = (c: string) =>
    service(`select * from public.consume_instagram_oauth_state('${c.repeat(64)}')`);
  await start("a");
  await start("b");
  expect(await finish("a")).toEqual([]);
  expect(await finish("b")).toEqual([{ expected_ig_user_id: ACCOUNT }]);
});

it("disconnect deletes the token, cancels waiting replies and stops automations", async () => {
  await connect(5);
  await t.db.exec(`
    alter table public.settings disable trigger guard_automations_setting;
    update public.settings set value = 'true' where key = 'automations.enabled';
    alter table public.settings enable trigger guard_automations_setting;
    insert into public.message_queue (instagram_account_id, message_type, comment_id, payload, idempotency_key)
    select id, 'private_reply', 'r', '{"text": "hi"}', 'waiting' from public.instagram_accounts where ig_user_id = '${ACCOUNT}';
  `);
  const disconnect = async () =>
    (await service<{ ok: boolean }>(`select public.disconnect_instagram() as ok`))[0]!.ok;
  expect(await disconnect()).toBe(true);

  expect(await current()).toBeUndefined();
  expect(await t.rows(`select 1 from vault.secrets`)).toHaveLength(0);
  expect(await account()).toMatchObject({
    is_active: false,
    permissions: [],
    token_expires_at: null,
  });
  expect(
    await t.rows(`select status from public.message_queue where idempotency_key = 'waiting'`),
  ).toEqual([{ status: "cancelled" }]);
  expect(
    await t.rows(`select value from public.settings where key = 'automations.enabled'`),
  ).toEqual([{ value: false }]);

  expect(await disconnect()).toBe(false);
  await connect(6);
  expect(await account()).toMatchObject({ is_active: true, disconnected_at: null });
});
