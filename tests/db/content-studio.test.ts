import { beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase } from "../support/pglite-supabase";

const ADMIN = "11111111-1111-4111-8111-111111111111";
const VIEWER = "22222222-2222-4222-8222-222222222222";
let t: Awaited<ReturnType<typeof createTestDatabase>>;
let acc: string;
let productId: string;
let linkId: string;

type Row = Record<string, unknown>;
const service = <T = Row>(sql: string) => t.as("service_role", null, () => t.rows<T>(sql));
const admin = <T = Row>(sql: string) => t.as("authenticated", ADMIN, () => t.rows<T>(sql));

beforeAll(async () => {
  t = await createTestDatabase({ seed: true });
  await t.db.exec(`
    insert into auth.users (id, email) values
      ('${ADMIN}', 'admin@dealkhoj.test'), ('${VIEWER}', 'viewer@dealkhoj.test');
    update public.profiles set role = 'admin' where id = '${ADMIN}';
  `);
  await service(
    `select public.save_instagram_connection('17841400000000001', 'dealkhoj', 'DealKhoj', null,
     null, '{instagram_basic,instagram_manage_comments,instagram_manage_messages,instagram_content_publish}',
     'EAA-token-number-1-0123456789', null)`,
  );
  acc = (
    await service<{ id: string }>(`select id from public.instagram_accounts where is_active`)
  )[0]!.id;

  const [link] = await t.rows<{ id: string; product_id: string }>(
    `select id, product_id from public.affiliate_links
     where is_active and allowed_channels @> array['instagram_dm']
     limit 1`,
  );
  linkId = link!.id;
  productId = link!.product_id;
});

describe("Content Studio schema & RLS", () => {
  it("restricts scheduled_reels and reel_publish_logs to admins", async () => {
    const [created] = await admin<{ id: string }>(
      `insert into public.scheduled_reels (
        instagram_account_id, title, caption, status, cloudinary_public_id, cloudinary_format, cloudinary_bytes
      ) values (
        '${acc}', 'RLS test', 'Caption', 'draft', 'reels-staging/rls/1', 'mp4', 1024000
      ) returning id`,
    );
    expect(created?.id).toBeTruthy();

    await t.as("authenticated", VIEWER, async () => {
      expect(await t.rows(`select * from public.scheduled_reels`)).toHaveLength(0);
      expect(await t.rows(`select * from public.reel_publish_logs`)).toHaveLength(0);
    });
    await t.as("anon", null, () =>
      expect(t.rows(`select * from public.scheduled_reels`)).rejects.toThrow(/permission denied/),
    );
    await admin(`delete from public.scheduled_reels where id = '${created!.id}'`);
  });

  it("enforces published_requires_id and 24h delete_after constraints", async () => {
    await expect(
      service(
        `insert into public.scheduled_reels (instagram_account_id, status) values ('${acc}', 'published')`,
      ),
    ).rejects.toThrow(/scheduled_reels_published_requires_id/);

    await expect(
      service(
        `insert into public.scheduled_reels (
          instagram_account_id, status, ig_media_id, published_at, publication_verified_at, cloudinary_delete_after
        ) values (
          '${acc}', 'published', '1800001', now(), now(), now() + interval '1 hour'
        )`,
      ),
    ).rejects.toThrow(/scheduled_reels_delete_after_safe/);
  });
});

describe("publishing, auto-activation & 24h cleanup RPCs", () => {
  it("holds reels missed by > 6h and moves crashed publishing leases to unknown", async () => {
    const [missed] = await service<{ id: string }>(
      `insert into public.scheduled_reels (
        instagram_account_id, status, scheduled_for, cloudinary_public_id, cloudinary_format
      ) values (
        '${acc}', 'scheduled', now() - interval '8 hours', 'reels-staging/t/missed', 'mp4'
      ) returning id`,
    );
    const [crashed] = await service<{ id: string }>(
      `insert into public.scheduled_reels (
        instagram_account_id, status, ig_container_id, locked_at, publish_started_at,
        cloudinary_public_id, cloudinary_format
      ) values (
        '${acc}', 'publishing', '179999', now() - interval '10 minutes', now() - interval '10 minutes',
        'reels-staging/t/crashed', 'mp4'
      ) returning id`,
    );

    const claimed = await service<{ id: string; status: string }>(
      `select id, status from public.claim_scheduled_reels(5)`,
    );
    expect(claimed.map((c) => c.id)).toContain(crashed!.id);
    expect(claimed.map((c) => c.id)).not.toContain(missed!.id);

    const [missedAfter] = await service<{ status: string; error_code: string }>(
      `select status, error_code from public.scheduled_reels where id = '${missed!.id}'`,
    );
    expect(missedAfter).toEqual({ status: "failed", error_code: "missed_schedule_window" });
  });

  it("upserts instagram_reels, activates automation, schedules 24h delete from publication_verified_at, and preserves history", async () => {
    const validPath =
      "reels-staging/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222201";
    const [sched] = await service<{ id: string }>(
      `insert into public.scheduled_reels (
        instagram_account_id, title, caption, status, scheduled_for,
        cloudinary_public_id, cloudinary_format, cloudinary_bytes,
        product_id, affiliate_link_id, auto_enable_automation,
        automation_name, trigger_keywords, match_mode,
        public_reply_template, private_reply_template
      ) values (
        '${acc}', 'Auto Reel', 'Buy now', 'processing', now(),
        '${validPath}', 'mp4', 5000000,
        '${productId}', '${linkId}', true,
        'Auto Reel DM', '{link,deal}', 'contains_word',
        'Sent DM!', 'Link: {{affiliate_url}} {{affiliate_disclosure}}'
      ) returning id`,
    );

    // Unverified publish (e.g. getMediaDetails failed) does NOT start cleanup clock!
    const [unverified] = await service<{
      published_reel_id: string;
      automation_id: string;
      automation_activation_status: string;
      publication_verified_at: string | null;
    }>(
      `select * from public.record_reel_published(
        '${sched!.id}', '1800000000123', 'https://www.instagram.com/reel/TEST123/', now() - interval '30 hours', 'Buy now', false
      )`,
    );
    expect(unverified!.automation_activation_status).toBe("active");
    expect(unverified!.publication_verified_at).toBeNull();
    expect(
      (await service<{ id: string }>(`select id from public.list_cloudinary_videos_for_cleanup(20)`)).map(
        (c) => c.id,
      ),
    ).not.toContain(sched!.id);

    // Comment poller automatically includes the newly published reel.
    const pollMedia = await service<{ ig_media_id: string }>(
      `select * from public.list_comment_poll_media('${acc}')`,
    );
    expect(pollMedia.map((r) => r.ig_media_id)).toContain("1800000000123");

    // Once verified, cleanup is still refused until 24h after publication_verified_at!
    const [pub] = await service<{
      published_reel_id: string;
      automation_id: string;
      publication_verified_at: string | null;
    }>(
      `select * from public.record_reel_published(
        '${sched!.id}', '1800000000123', 'https://www.instagram.com/reel/TEST123/', now() - interval '30 hours', 'Buy now', true
      )`,
    );
    expect(pub!.publication_verified_at).toBeTruthy();
    expect(
      (await service<{ id: string }>(`select id from public.list_cloudinary_videos_for_cleanup(20)`)).map(
        (c) => c.id,
      ),
    ).not.toContain(sched!.id);

    // Simulate 25h elapsed since publication_verified_at -> now eligible!
    await service(
      `update public.scheduled_reels
       set publication_verified_at = now() - interval '25 hours',
           cloudinary_delete_after = now() - interval '1 hour'
       where id = '${sched!.id}'`,
    );
    const candidates = await service<{ id: string }>(
      `select id from public.list_cloudinary_videos_for_cleanup(10)`,
    );
    expect(candidates.map((c) => c.id)).toContain(sched!.id);

    // Product image path must NEVER be returned even if published > 24h ago.
    const [badProd] = await service<{ id: string }>(
      `insert into public.scheduled_reels (
        instagram_account_id, status, ig_media_id, published_at, publication_verified_at,
        cloudinary_delete_after, cloudinary_public_id, cloudinary_format
      ) values (
        '${acc}', 'published', '1800000000777', now() - interval '48 hours', now() - interval '48 hours',
        now() - interval '24 hours', 'products/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222299', 'mp4'
      ) returning id`,
    );
    expect(
      (await service<{ id: string }>(`select id from public.list_cloudinary_videos_for_cleanup(50)`)).map(
        (c) => c.id,
      ),
    ).not.toContain(badProd!.id);

    await service(`select public.record_cloudinary_video_cleanup('${sched!.id}', true, null)`);

    // Permanent records survive Cloudinary deletion.
    const [after] = await service<{
      status: string;
      ig_media_id: string;
      cloudinary_deleted_at: string | null;
      automation_id: string;
      published_reel_id: string;
    }>(
      `select status, ig_media_id, cloudinary_deleted_at, automation_id, published_reel_id
       from public.scheduled_reels where id = '${sched!.id}'`,
    );
    expect(after!.status).toBe("published");
    expect(after!.ig_media_id).toBe("1800000000123");
    expect(after!.cloudinary_deleted_at).toBeTruthy();
    expect(after!.automation_id).toBe(pub!.automation_id);
    expect(after!.published_reel_id).toBe(pub!.published_reel_id);
  });

  it("keeps published reel intact when an automation guard rejects activation", async () => {
    const [sched] = await service<{ id: string }>(
      `insert into public.scheduled_reels (
        instagram_account_id, title, status, cloudinary_public_id, cloudinary_format,
        product_id, affiliate_link_id, auto_enable_automation,
        trigger_keywords, match_mode, public_reply_template, private_reply_template
      ) values (
        '${acc}', 'Guard Reel', 'processing', 'reels-staging/t/guard', 'mp4',
        '${productId}', '${linkId}', true,
        '{buy}', 'contains_word', 'https://illegal-public-link.example', 'Link: {{affiliate_url}} {{affiliate_disclosure}}'
      ) returning id`,
    );

    const [pub] = await service<{
      published_reel_id: string;
      automation_activation_status: string;
    }>(
      `select * from public.record_reel_published(
        '${sched!.id}', '1800000000999', 'https://www.instagram.com/reel/GUARD999/', now(), 'Guard caption'
      )`,
    );
    expect(pub!.published_reel_id).toBeTruthy();
    expect(pub!.automation_activation_status).toBe("failed_guard");

    // Not eligible for Cloudinary cleanup yet (published just now < 24h ago).
    const candidates = await service<{ id: string }>(
      `select id from public.list_cloudinary_videos_for_cleanup(20)`,
    );
    expect(candidates.map((c) => c.id)).not.toContain(sched!.id);

    // Fix the invalid public reply template and retry ONLY automation activation.
    await service(
      `update public.scheduled_reels
       set public_reply_template = 'Sent link in DM!'
       where id = '${sched!.id}'`,
    );
    await service(
      `update public.automations
       set public_reply_template = 'Sent link in DM!'
       where id = (select automation_id from public.scheduled_reels where id = '${sched!.id}')`,
    );
    const [retried] = await admin<{
      automation_id: string;
      automation_activation_status: string;
    }>(`select * from public.retry_reel_automation_activation('${sched!.id}')`);
    expect(retried!.automation_activation_status).toBe("active");

    // Permanent IG media ID stayed untouched.
    const [afterRetry] = await service<{ ig_media_id: string; status: string }>(
      `select ig_media_id, status from public.scheduled_reels where id = '${sched!.id}'`,
    );
    expect(afterRetry).toEqual({ ig_media_id: "1800000000999", status: "published" });
  });

  it("never auto-deletes cancelled or abandoned uploads, and honors global pause", async () => {
    const [cancelled] = await service<{ id: string }>(
      `insert into public.scheduled_reels (
        instagram_account_id, status, cloudinary_public_id, cloudinary_format, cloudinary_delete_after
      ) values (
        '${acc}', 'cancelled', 'reels-staging/t/cancelled', 'mp4', now() - interval '2 days'
      ) returning id`,
    );
    const [abandoned] = await service<{ id: string }>(
      `insert into public.scheduled_reels (
        instagram_account_id, status, cloudinary_public_id, cloudinary_format, created_at
      ) values (
        '${acc}', 'uploading', 'reels-staging/t/abandoned', 'mp4', now() - interval '3 days'
      ) returning id`,
    );
    const cleanup = await service<{ id: string }>(
      `select id from public.list_cloudinary_videos_for_cleanup(50)`,
    );
    expect(cleanup.map((c) => c.id)).not.toContain(cancelled!.id);
    expect(cleanup.map((c) => c.id)).not.toContain(abandoned!.id);

    // Global pause blocks NEW `scheduled` starts while STILL reconciling `unknown`.
    const [pausedSched] = await service<{ id: string }>(
      `insert into public.scheduled_reels (
        instagram_account_id, status, scheduled_for, cloudinary_public_id, cloudinary_format
      ) values (
        '${acc}', 'scheduled', now() - interval '5 minutes', 'reels-staging/t/paused', 'mp4'
      ) returning id`,
    );
    const [inFlightUnknown] = await service<{ id: string }>(
      `insert into public.scheduled_reels (
        instagram_account_id, status, ig_container_id, publish_started_at, next_attempt_at,
        cloudinary_public_id, cloudinary_format
      ) values (
        '${acc}', 'unknown', '179888', now() - interval '10 minutes', now() - interval '1 minute',
        'reels-staging/t/unknown-paused', 'mp4'
      ) returning id`,
    );
    await service(`update public.settings set value = 'false'::jsonb where key = 'studio.enabled'`);
    const whilePaused = await service<{ id: string }>(`select id from public.claim_scheduled_reels(5)`);
    expect(whilePaused.map((r) => r.id)).not.toContain(pausedSched!.id);
    expect(whilePaused.map((r) => r.id)).toContain(inFlightUnknown!.id);
    await service(`update public.settings set value = 'true'::jsonb where key = 'studio.enabled'`);

    // Admin health RPC works; anon is rejected.
    const [health] = await admin<{ studio_enabled: boolean; manual_cleanup_count: number }>(
      `select * from public.get_studio_health()`,
    );
    expect(health!.studio_enabled).toBe(true);
    expect(Number(health!.manual_cleanup_count)).toBeGreaterThanOrEqual(2);
    await t.as("anon", null, () =>
      expect(t.rows(`select * from public.get_studio_health()`)).rejects.toThrow(/permission denied/),
    );
  });

  it("keeps private.schedule_jobs scoped to existing 4 jobs and isolates Studio Cron", async () => {
    await t.db.exec(`
      create schema if not exists cron;
      create schema if not exists net;
      create table if not exists cron.job (jobid serial primary key, jobname text unique, schedule text, command text);
      create or replace function cron.schedule(n text, s text, c text) returns bigint language sql as
        $$ insert into cron.job (jobname, schedule, command) values (n, s, c)
           on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command
           returning jobid::bigint $$;
      create or replace function cron.unschedule(p_id bigint) returns boolean language plpgsql as
        $$ begin delete from cron.job where jobid = p_id; return found; end $$;
    `);
    await t.db.exec(`select private.schedule_jobs('https://ref.supabase.co', '${"s".repeat(64)}')`);
    const before = await t.rows<{ jobname: string }>(`select jobname from cron.job order by 1`);
    expect(before.map((j) => j.jobname)).toEqual([
      "poll-instagram-comments",
      "purge-webhook-events",
      "refresh-instagram-token",
      "send-private-reply",
    ]);

    await t.db.exec(`select private.schedule_studio_jobs()`);
    const afterEnable = await t.rows<{ jobname: string }>(`select jobname from cron.job order by 1`);
    expect(afterEnable.map((j) => j.jobname)).toEqual([
      "cleanup-reel-videos",
      "poll-instagram-comments",
      "publish-scheduled-reels",
      "purge-webhook-events",
      "refresh-instagram-token",
      "send-private-reply",
    ]);

    await t.db.exec(`select private.unschedule_studio_jobs()`);
    const afterRollback = await t.rows<{ jobname: string }>(`select jobname from cron.job order by 1`);
    expect(afterRollback.map((j) => j.jobname)).toEqual([
      "poll-instagram-comments",
      "purge-webhook-events",
      "refresh-instagram-token",
      "send-private-reply",
    ]);
  });
});
