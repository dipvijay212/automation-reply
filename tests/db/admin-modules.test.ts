import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestDatabase } from "../support/pglite-supabase";

const ADMIN = "11111111-1111-4111-8111-111111111111";
const VIEWER = "22222222-2222-4222-8222-222222222222";
type Row = Record<string, unknown>;

let t: Awaited<ReturnType<typeof createTestDatabase>>;
let acc: string;
let product: string;
let link: string;
let automation: string;

const asAdmin = <T = Row>(sql: string) => t.as("authenticated", ADMIN, () => t.rows<T>(sql));
const asViewer = <T = Row>(sql: string) => t.as("authenticated", VIEWER, () => t.rows<T>(sql));
const asAnon = <T = Row>(sql: string) => t.as("anon", null, () => t.rows<T>(sql));

const setSwitch = (on: boolean) =>
  t.db.exec(`
    alter table public.settings disable trigger guard_automations_setting;
    update public.settings set value = '${on}' where key = 'automations.enabled';
    alter table public.settings enable trigger guard_automations_setting;`);

beforeAll(async () => {
  t = await createTestDatabase({ seed: true });
  await t.db.exec(`
    insert into auth.users (id, email) values ('${ADMIN}', 'admin@dealkhoj.test'), ('${VIEWER}', 'v@x.test');
    update public.profiles set role = 'admin' where id = '${ADMIN}';
    update public.instagram_accounts set is_active = true, token_expires_at = now() + interval '50 days';
  `);
  acc = (await t.rows<{ id: string }>("select id from public.instagram_accounts"))[0]!.id;
  const [row] = await t.rows<{ id: string; product_id: string }>(
    "select id, product_id from public.affiliate_links where 'instagram_dm' = any (allowed_channels)",
  );
  link = row!.id;
  product = row!.product_id;
});

beforeEach(async () => {
  await t.db.exec(`
    delete from public.message_logs;
    delete from public.message_queue;
    delete from public.webhook_events;
    delete from public.instagram_test_replies;
    delete from public.automations;
    delete from public.analytics_counts;
    delete from public.audit_logs;
    update public.products set is_active = true, archived_at = null where id = '${product}';
    update public.affiliate_links set is_active = true where id = '${link}';
    update public.instagram_accounts set health = 'ok', is_active = true, token_expires_at = now() + interval '50 days';
  `);
  await setSwitch(true);
  automation = (
    await t.rows<{ id: string }>(`
      insert into public.automations (name, product_id, affiliate_link_id, trigger_keywords, match_mode, private_reply_template, is_enabled)
      values ('A1', '${product}', '${link}', '{"link","price"}', 'contains_word', '{{affiliate_url}}', true)
      returning id`)
  )[0]!.id;
});

describe("matched keyword tracking", () => {
  it("stores the matching trigger keyword when queueing a private reply", async () => {
    const [ev] = await t.rows<{ id: string }>(`
      insert into public.webhook_events (field, instagram_account_id, dedupe_key, payload, signature_valid, status, locked_at, attempts)
      values ('comments', '${acc}', 'comment:178:c_kw', '{"value":{"id":"c_kw","text":"send PRICE please!"}}', true, 'queued', now(), 1)
      returning id`);
    await t.as("service_role", null, () =>
      t.rows(
        `select public.queue_private_reply('${ev!.id}', 1, '${automation}', 'https://example.com/a', null, now() + interval '7 days')`,
      ),
    );
    const [job] = await t.rows<{ matched_keyword: string | null }>(
      "select matched_keyword from public.message_queue where comment_id = 'c_kw'",
    );
    expect(job?.matched_keyword).toBe("price");
  });
});

describe("safe retry of failed jobs", () => {
  async function insertJob(status: string, reasonCode: string | null, attempts = 1) {
    const [ev] = await t.rows<{ id: string }>(`
      insert into public.webhook_events (field, instagram_account_id, dedupe_key, payload, signature_valid, status)
      values ('comments', '${acc}', 'comment:178:c_${status}_${reasonCode}', '{}', true, '${status === "accepted" ? "processed" : "failed"}')
      returning id`);
    const [job] = await t.rows<{ id: string }>(`
      insert into public.message_queue
        (instagram_account_id, automation_id, product_id, affiliate_link_id, webhook_event_id,
         message_type, comment_id, payload, idempotency_key, status, reason_code, attempts, max_attempts,
         expires_at, completed_at, meta_message_id)
      values
        ('${acc}', '${automation}', '${product}', '${link}', '${ev!.id}', 'private_reply',
         'c_${status}_${reasonCode}', '{"text":"hi"}', 'k_${status}_${reasonCode}', '${status}',
         ${reasonCode ? `'${reasonCode}'` : "null"}, ${attempts}, 3, now() + interval '5 days',
         ${status === "pending" ? "null" : "now()"}, ${status === "accepted" ? "'mid_1'" : "null"})
      returning id`);
    return job!.id;
  }

  it("never retries uncertain jobs or permanent failure reasons", async () => {
    const uncertainId = await insertJob("uncertain", "no_clear_answer");
    await expect(asAdmin(`select public.retry_failed_message('${uncertainId}')`)).rejects.toMatchObject({
      code: "DK030",
    });

    const permId = await insertJob("failed", "comment_not_found");
    await expect(asAdmin(`select public.retry_failed_message('${permId}')`)).rejects.toMatchObject({
      code: "DK032",
    });

    const notSentId = await insertJob("failed", "not_sent");
    await expect(asAdmin(`select public.retry_failed_message('${notSentId}')`)).rejects.toMatchObject({
      code: "DK032",
    });
  });

  it("checks current blockers and enforces admin-only access", async () => {
    const id = await insertJob("failed", "rate_limited", 3);
    await expect(asViewer(`select public.retry_failed_message('${id}')`)).rejects.toThrow(
      /permission denied/,
    );
    await expect(asAnon(`select public.retry_failed_message('${id}')`)).rejects.toThrow(
      /permission denied/,
    );

    await setSwitch(false);
    await expect(asAdmin(`select public.retry_failed_message('${id}')`)).rejects.toMatchObject({
      code: "DK031",
      detail: "automations_off",
    });

    await setSwitch(true);
    await asAdmin(`select public.retry_failed_message('${id}')`);
    const [updated] = await t.rows<{ status: string; max_attempts: number; completed_at: unknown }>(
      `select status, max_attempts, completed_at from public.message_queue where id = '${id}'`,
    );
    expect(updated).toEqual({ status: "pending", max_attempts: 4, completed_at: null });

    const audits = await t.rows<{ action: string }>(
      `select action from public.audit_logs where table_name = 'message_queue' and record_id = '${id}'`,
    );
    expect(audits).toEqual([{ action: "retry_job" }]);
  });
});

describe("retention purge and system health RPCs", () => {
  it("purges expired events and logs while keeping uncertain jobs, POC proof, and analytics counts", async () => {
    await t.db.exec(`
      insert into public.webhook_events (field, instagram_account_id, dedupe_key, payload, signature_valid, status, received_at, last_delivered_at)
      values ('comments', '${acc}', 'old_ev', '{"value":{"id":"c1"}}', true, 'ignored', now() - interval '60 days', now() - interval '60 days');

      insert into public.message_queue (instagram_account_id, product_id, message_type, comment_id, payload, idempotency_key, status, completed_at)
      values
        ('${acc}', '${product}', 'private_reply', 'c_old_done', '{"text":"hi"}', 'k_old_done', 'failed', now() - interval '120 days'),
        ('${acc}', '${product}', 'private_reply', 'c_old_uncertain', '{"text":"hi"}', 'k_old_unc', 'uncertain', now() - interval '120 days');

      insert into public.instagram_test_replies (instagram_account_id, comment_id, message_text, status, message_id, created_at, updated_at)
      values ('${acc}', 'c_poc', 'Test', 'sent', 'mid_poc', now() - interval '200 days', now() - interval '200 days');
    `);

    const [preview] = await asAdmin<{
      expired_webhook_events: number;
      expired_message_jobs: number;
    }>("select * from public.get_retention_preview()");
    expect(Number(preview!.expired_webhook_events)).toBe(1);
    expect(Number(preview!.expired_message_jobs)).toBe(1);

    const [purged] = await asAdmin<{
      webhook_events_deleted: number;
      message_jobs_deleted: number;
    }>("select * from public.purge_expired_event_data()");
    expect(Number(purged!.webhook_events_deleted)).toBe(1);
    expect(Number(purged!.message_jobs_deleted)).toBe(1);

    // Uncertain job and latest sent POC proof must survive purge
    expect(
      await t.rows("select comment_id from public.message_queue where status = 'uncertain'"),
    ).toHaveLength(1);
    expect(
      await t.rows("select id from public.instagram_test_replies where status = 'sent'"),
    ).toHaveLength(1);

    // Analytics counts trigger preserved the purged comment and failed reply
    const counts = await t.rows<{ metric: string; n: number }>(
      "select metric, n from public.analytics_counts order by metric",
    );
    expect(counts.map((c) => [c.metric, Number(c.n)])).toEqual([
      ["comment_received", 1],
      ["reply_failed", 1],
    ]);
  });

  it("returns live health details only to admin and exposes safe brand config to anon", async () => {
    await expect(asViewer("select * from public.get_system_health_details()")).rejects.toThrow(
      /permission denied/,
    );
    const [health] = await asAdmin<{ cron_available: boolean }>(
      "select * from public.get_system_health_details()",
    );
    expect(health).toHaveProperty("pending_jobs");
    expect(health).toHaveProperty("failed_jobs");
    expect(health!.cron_available).toBe(false);

    const [brand] = await asAnon<{ brand_name: string }>("select * from public.get_brand_config()");
    expect(brand?.brand_name).toBe("DealKhoj");

    await expect(asViewer("select * from public.get_storage_health()")).rejects.toThrow(
      /permission denied/,
    );
    const [storage] = await asAdmin<{
      bucket_files: number;
      tracked_bytes: number;
      storage_limit_mb: number;
    }>("select * from public.get_storage_health()");
    expect(Number(storage?.storage_limit_mb)).toBe(1000);
    expect(Number(storage?.bucket_files)).toBeGreaterThanOrEqual(0);
    expect(Number(storage?.tracked_bytes)).toBeGreaterThanOrEqual(0);
  });

  it("enforces settings validation bounds", async () => {
    await expect(
      asAdmin(`update public.settings set value = '1' where key = 'webhooks.retention_days'`),
    ).rejects.toThrow(/retention bounds/);
    await expect(
      asAdmin(`update public.settings set value = '"http://insecure.com/logo.png"' where key = 'brand.logo_url'`),
    ).rejects.toThrow(/https/);
    await expect(
      asAdmin(`update public.settings set value = '"javascript:alert(1)"' where key = 'whatsapp.channel_url'`),
    ).rejects.toThrow(/https/);
  });
});

