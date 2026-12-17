import { expect, it } from "vitest";

import { createTestDatabase } from "../support/pglite-supabase";

it("keeps the jobs of the earlier queue, and never frees one that may have been sent", async () => {
  const t = await createTestDatabase({ seed: true, before: "20261227" });
  const add = (id: string, status: string, columns = "", values = "") =>
    t.db.exec(`insert into public.message_queue (instagram_account_id, automation_id, message_type,
        recipient_id, message_text, public_reply_text, idempotency_key, status, attempts ${columns})
      select instagram_account_id, a.id, 'private_reply', '${id}', 'Hi', 'Check your DM', '${id}',
        '${status}', 1 ${values}
      from public.automations a join public.instagram_reels r on r.id = a.reel_id limit 1`);
  await add("waiting", "queued");
  await add("held", "processing", ", locked_at", ", now()");
  await add("started", "processing", ", locked_at, send_started_at", ", now(), now()");
  await add("done", "sent", ", sent_at, meta_message_id", ", now(), 'mid'");
  await add("unclear", "unknown");
  await add("refused", "failed");
  await t.migrateRest();

  const rows = await t.rows<Record<string, unknown>>(
    `select comment_id, status, payload, send_attempt, completed_at is not null as completed,
       product_id is not null and affiliate_link_id is not null as linked
     from public.message_queue`,
  );
  expect(
    Object.fromEntries(rows.map((r) => [r.comment_id, [r.status, r.send_attempt, r.completed]])),
  ).toEqual({
    waiting: ["pending", null, false],
    held: ["processing", null, false],
    started: ["processing", 1, false],
    done: ["accepted", null, true],
    unclear: ["uncertain", null, true],
    refused: ["failed", null, true],
  });
  expect(rows[0]).toMatchObject({
    payload: { text: "Hi", public_reply_text: "Check your DM" },
    linked: true,
  });
});
