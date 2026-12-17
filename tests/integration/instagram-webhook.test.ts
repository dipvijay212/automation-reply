import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AcceptedEvent, Deps } from "../../supabase/functions/_shared/instagram/types.ts";
import { handleWebhook } from "../../supabase/functions/_shared/instagram/webhook.ts";

/** The receiver with a fake database. Payload shapes follow Meta's documentation. */
const IG_ID = "17841400000000001";
const CUSTOMER = "998877665544";
let saved: AcceptedEvent[];
let acceptEvents: ReturnType<typeof vi.fn>;
let getWebhookAccount: ReturnType<typeof vi.fn>;
let claimComments: ReturnType<typeof vi.fn>;
let background: Promise<unknown>[];
let deps: Deps;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  saved = [];
  acceptEvents = vi.fn(async (events: AcceptedEvent[]) => void saved.push(...events));
  getWebhookAccount = vi.fn(async () => ({
    accountId: "acc",
    igUserId: IG_ID,
    username: "dealkhoj",
  }));
  claimComments = vi.fn(async () => []);
  background = [];
  deps = {
    store: { acceptEvents, getWebhookAccount, claimComments, claimMessage: async () => null },
    now: () => new Date(),
    background: (work: Promise<void>) => void background.push(work),
    // Any use of Meta's API here would throw.
    meta: undefined,
    config: {
      webhookSecrets: [
        { name: "META_APP_SECRET", value: "meta-secret" },
        { name: "INSTAGRAM_APP_SECRET", value: "ig-secret" },
      ],
      verifyToken: "verify-me",
    },
  } as unknown as Deps;
});

const sign = (raw: string, secret = "meta-secret") =>
  `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
const send = (raw: string, signature: string | null = sign(raw)) =>
  handleWebhook(
    new Request("https://fn.test", {
      method: "POST",
      headers: signature === null ? {} : { "x-hub-signature-256": signature },
      body: raw,
    }),
    deps,
  );
const deliver = (entry: unknown) => send(JSON.stringify({ object: "instagram", entry }));
const comment = (id = "18000000000000001", extra: object = {}) => ({
  id,
  text: "price?",
  from: { id: CUSTOMER, username: "someone" },
  media: { id: "1790", media_product_type: "REELS", secret_extra: "x" },
  ...extra,
});
const commentEntry = (value: object = comment(), id = IG_ID) => ({
  id,
  time: 1_766_000_000,
  field: "comments",
  value,
});
const dm = (message: object, sender = CUSTOMER, recipient = IG_ID) => ({
  id: IG_ID,
  time: 1_766_000_000_000,
  messaging: [
    { sender: { id: sender }, recipient: { id: recipient }, timestamp: 1_766_000_000_123, message },
  ],
});

describe("verification handshake", () => {
  const get = (params: Record<string, string>) =>
    handleWebhook(new Request(`https://fn.test?${new URLSearchParams(params)}`), deps);
  const good = {
    "hub.mode": "subscribe",
    "hub.verify_token": "verify-me",
    "hub.challenge": "1158201444",
  };

  it("returns exactly the challenge", async () => {
    const response = await get(good);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("1158201444");
    expect(response.headers.get("content-type")).toMatch(/^text\/plain/);
  });

  it("refuses a wrong token or mode, or a missing challenge", async () => {
    for (const bad of [
      { ...good, "hub.verify_token": "wrong" },
      { ...good, "hub.verify_token": "" },
      { ...good, "hub.mode": "unsubscribe" },
      { ...good, "hub.challenge": "" },
      {},
    ]) {
      const response = await get(bad as Record<string, string>);
      expect(response.status).toBe(403);
      expect(await response.text()).not.toContain("1158201444");
    }
  });
});

describe("signatures", () => {
  const raw = JSON.stringify({ object: "instagram", entry: [commentEntry()] });

  it("accepts either app secret and notes which one matched", async () => {
    expect((await send(raw)).status).toBe(200);
    expect((await send(raw, sign(raw, "ig-secret"))).status).toBe(200);
    expect(saved.map((e) => e.payload.signed_with)).toEqual([
      "META_APP_SECRET",
      "INSTAGRAM_APP_SECRET",
    ]);
  });

  it("checks the raw bytes, not the parsed JSON", async () => {
    const odd = `{ "object" : "instagram", "entry": [${JSON.stringify(
      commentEntry(comment("1", { text: "x" })),
    ).replace('"x"', '"\\u0939\\u0948 \\ud83d\\udd25"')}] }`;
    expect((await send(odd)).status).toBe(200);
    expect(saved[0]!.payload.value).toMatchObject({ text: "है 🔥" });
  });

  it("rejects missing, wrong, malformed and reused signatures without storing anything", async () => {
    for (const signature of [
      null,
      "",
      "sha256=",
      sign(raw, "other"),
      sign(raw).slice(0, -1),
      sign(raw).replace("sha256=", "sha1="),
      sign(raw + " "),
    ]) {
      expect((await send(raw, signature)).status).toBe(401);
    }
    expect(getWebhookAccount).not.toHaveBeenCalled();
    expect(acceptEvents).not.toHaveBeenCalled();
  });

  it("refuses oversized bodies, also without a content length", async () => {
    const chunk = new Uint8Array(1024 * 1024);
    let sent = 0;
    const body = new ReadableStream({
      pull(controller) {
        sent += 1;
        controller.enqueue(chunk);
      },
    });
    const request = new Request("https://fn.test", {
      method: "POST",
      body,
      duplex: "half",
    } as RequestInit);
    expect((await handleWebhook(request, deps)).status).toBe(413);
    expect(sent).toBeLessThan(10);
  });
});

describe("malformed payloads", () => {
  it("refuses bodies that aren't a webhook delivery", async () => {
    for (const raw of ["", "not json", "null", "[]", "{}", '{"object":"instagram","entry":{}}']) {
      expect((await send(raw)).status).toBe(400);
    }
    expect(acceptEvents).not.toHaveBeenCalled();
  });

  it("acknowledges other objects and fields without storing them", async () => {
    const page = JSON.stringify({ object: "page", entry: [commentEntry()] });
    expect((await send(page)).status).toBe(200);
    expect(
      (await deliver([{ id: IG_ID, field: "story_insights", value: { media_id: "1" } }])).status,
    ).toBe(200);
    expect(acceptEvents).not.toHaveBeenCalled();
  });

  it("skips broken events but keeps the good ones next to them", async () => {
    const response = await deliver([
      null,
      "x",
      { id: 17841400000000001, field: "comments", value: comment("1") },
      commentEntry(comment("../me")),
      commentEntry({ text: "no id" }),
      { id: IG_ID, messaging: [{}, { sender: {}, recipient: {}, message: { mid: "m" } }] },
      commentEntry(comment("2")),
    ]);
    expect(response.status).toBe(200);
    expect(saved.map((e) => (e.payload.value as { id: string }).id)).toEqual(["2"]);
  });

  it("removes characters the database can't store", async () => {
    await deliver([commentEntry(comment("1", { text: "a\0b\ud83d" }))]);
    expect(saved[0]!.payload.value).toMatchObject({ text: "ab" });
  });
});

describe("comment events", () => {
  it("handles many in one delivery, in both documented formats, in one write", async () => {
    const { id, ...rest } = comment("3");
    await deliver([
      commentEntry(comment("1")),
      {
        id: IG_ID,
        time: 1_766_000_000,
        changes: [
          { field: "comments", value: comment("2") },
          { field: "comments", value: { ...rest, comment_id: id } },
          { field: "live_comments", value: comment("4") },
        ],
      },
    ]);
    expect(acceptEvents).toHaveBeenCalledOnce();
    expect(saved.map((e) => [e.field, e.dedupe_key])).toEqual([
      ["comments", `comment:${IG_ID}:1`],
      ["comments", `comment:${IG_ID}:2`],
      ["comments", `comment:${IG_ID}:3`],
      ["live_comments", `comment:${IG_ID}:4`],
    ]);
    expect(saved[0]).toMatchObject({
      account_id: "acc",
      ignored: null,
      occurred_at: "2025-12-17T19:33:20.000Z",
    });
  });

  it("stores only the needed fields", async () => {
    await deliver([commentEntry()]);
    expect(saved[0]!.payload.value).toEqual({
      id: "18000000000000001",
      text: "price?",
      from: { id: CUSTOMER, username: "someone" },
      media: { id: "1790", original_media_id: null, media_product_type: "REELS" },
      parent_id: null,
    });
  });

  it("gives a repeated delivery the same key", async () => {
    await deliver([commentEntry()]);
    await deliver([{ ...commentEntry(), time: 1_766_009_999 }]);
    expect(saved[0]!.dedupe_key).toBe(saved[1]!.dedupe_key);
  });

  it("ignores other accounts and our own comments, without their content", async () => {
    await deliver([
      commentEntry(comment("1"), "0"),
      commentEntry(comment("2", { from: { id: "5", username: "dealkhoj" } })),
      commentEntry(comment("3", { from: { id: IG_ID } })),
    ]);
    expect(saved.map((e) => [e.account_id, Boolean(e.ignored)])).toEqual([
      [null, true],
      ["acc", true],
      ["acc", true],
    ]);
    expect(JSON.stringify(saved)).not.toMatch(/someone|price\?/);
  });
});

describe("messages", () => {
  const mid = "aWdfZAG1faXRlbToxOk=".repeat(20);

  it("stores text and attachment types, not attachment addresses", async () => {
    await deliver([
      dm({
        mid,
        text: "LINK",
        attachments: [{ type: "image", payload: { url: "https://cdn.test/private.jpg" } }],
      }),
    ]);
    expect(saved[0]).toMatchObject({
      field: "messages",
      account_id: "acc",
      ignored: null,
      occurred_at: "2025-12-17T19:33:20.123Z",
      payload: { value: { id: mid, text: "LINK", attachment_types: ["image"] } },
    });
    expect(saved[0]!.dedupe_key).toMatch(/^message:[0-9a-f]{64}$/);
    expect(JSON.stringify(saved)).not.toContain("cdn.test");
  });

  it("ignores echoes and messages to another account, without their content", async () => {
    await deliver([
      dm({ mid: "m1", text: "our reply", is_echo: true }, IG_ID, CUSTOMER),
      dm({ mid: "m2", text: "not for us" }, CUSTOMER, "123"),
    ]);
    expect(saved.map((e) => e.ignored)).toEqual([
      expect.stringMatching(/itself/),
      expect.stringMatching(/Not for/),
    ]);
    expect(JSON.stringify(saved)).not.toMatch(/our reply|not for us/);
  });

  it("gives a deletion the original's key, so its text is erased", async () => {
    await deliver([dm({ mid, text: "my number is 123" })]);
    await deliver([dm({ mid, is_deleted: true, text: "my number is 123" })]);
    expect(saved[1]!.dedupe_key).toBe(saved[0]!.dedupe_key);
    expect(saved[1]).toMatchObject({ deleted: true, payload: { value: { id: mid } } });
    expect(JSON.stringify(saved[1])).not.toContain("number");
  });

  it("reads the dashboard's test format and button presses", async () => {
    const people = { sender: { id: CUSTOMER }, recipient: { id: IG_ID } };
    await deliver([
      {
        id: IG_ID,
        changes: [{ field: "messages", value: { ...people, message: { mid: "m1", text: "hi" } } }],
      },
      {
        id: "555",
        messaging: [
          { ...people, timestamp: 1, postback: { mid: "m2", title: "Buy", payload: "B" } },
        ],
      },
    ]);
    expect(saved.map((e) => [e.field, e.account_id])).toEqual([
      ["messages", "acc"],
      ["messaging_postbacks", "acc"],
    ]);
  });
});

describe("answering Meta", () => {
  it("answers 200 only after the events are stored", async () => {
    let stored = false;
    acceptEvents.mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      stored = true;
    });
    expect((await deliver([commentEntry()])).status).toBe(200);
    expect(stored).toBe(true);
  });

  it("asks for a new delivery when storing fails, and logs no customer data", async () => {
    acceptEvents.mockRejectedValueOnce(new Error("Database: store events: down"));
    expect((await deliver([commentEntry()])).status).toBe(500);
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).not.toMatch(/someone|price\?|secret|998877/);
  });

  it("stores nothing while no account is connected", async () => {
    getWebhookAccount.mockResolvedValueOnce(null);
    expect((await deliver([commentEntry()])).status).toBe(200);
    expect(acceptEvents).not.toHaveBeenCalled();
  });
});

it("starts the worker after storing a comment, but not for anything else", async () => {
  await deliver([commentEntry(comment("1", { from: { id: IG_ID } })), dm({ mid: "m", text: "x" })]);
  expect(background).toHaveLength(0);
  await deliver([commentEntry()]);
  expect(background).toHaveLength(1);
  // A broken worker can't turn into an unhandled error.
  claimComments.mockRejectedValueOnce(new Error("down"));
  await deliver([commentEntry()]);
  await expect(Promise.all(background)).resolves.toBeDefined();
});

it("only skips the Supabase JWT where the caller can't have one", () => {
  const config = readFileSync("supabase/config.jsonc", "utf8");
  const open = [...config.matchAll(/"([\w-]+)": \{ "verify_jwt": false \}/g)].map((m) => m[1]);
  expect(open.sort()).toEqual([
    "health", // cron secret
    "instagram-callback", // single-use OAuth state
    "instagram-webhook", // Meta's signature
    "refresh-instagram-token", // cron secret or admin JWT
    "send-private-reply", // cron secret
  ]);
});
