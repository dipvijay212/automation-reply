import { expect, it } from "vitest";

import { retryTime } from "../../supabase/functions/_shared/instagram/backoff.ts";
import {
  type MetaApiError,
  createMetaClient,
} from "../../supabase/functions/_shared/instagram/meta.ts";

const NOW = new Date("2026-12-17T10:00:00Z");
const minutes = (...args: [number, number?, (() => number)?]) =>
  (Date.parse(retryTime(NOW, ...args)) - NOW.getTime()) / 60_000;

it("grows fourfold with a random half, up to an hour", () => {
  expect([1, 2, 3, 4, 9].map((n) => minutes(n, 0, () => 1))).toEqual([1, 4, 16, 60, 60]);
  expect([1, 2, 3, 4, 9].map((n) => minutes(n, 0, () => 0))).toEqual([0.5, 2, 8, 30, 30]);
});

it("is never earlier than Meta asked for", () => {
  expect(minutes(1, 42, () => 0)).toBe(42.5);
});

it("reads Retry-After in seconds and as a date, next to Meta's usage header", async () => {
  const waitFor = async (headers: Record<string, string>) => {
    const meta = createMetaClient({
      appId: "a",
      appSecret: "s",
      version: "v27.0",
      fetch: (async () =>
        Response.json(
          { error: { message: "Slow down", code: 4 } },
          { status: 400, headers },
        )) as typeof fetch,
    });
    const error = await meta.getComment("1", "token").catch((e: unknown) => e);
    return (error as MetaApiError).details.retryAfterMinutes;
  };
  const usage = { "x-business-use-case-usage": '{"1":[{"estimated_time_to_regain_access":19}]}' };
  expect(await waitFor({})).toBeUndefined();
  expect(await waitFor({ "retry-after": "90" })).toBe(2);
  expect(await waitFor({ "retry-after": new Date(Date.now() + 299_000).toUTCString() })).toBe(5);
  expect(await waitFor({ "retry-after": "nonsense" })).toBeUndefined();
  expect(await waitFor({ ...usage, "retry-after": "90" })).toBe(19);
});
