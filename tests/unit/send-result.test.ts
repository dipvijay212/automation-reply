import { describe, expect, it } from "vitest";

import {
  MetaApiError,
  MetaNoAnswerError,
} from "../../supabase/functions/_shared/instagram/meta.ts";
import { classify } from "../../supabase/functions/_shared/instagram/health.ts";
import { explain, isUnclear } from "../../supabase/functions/_shared/instagram/send-result.ts";

/** What Meta's error codes mean for a message. */
const error = (code?: number, subcode?: number, httpStatus = 400) =>
  new MetaApiError({ httpStatus, message: "Nope", code, subcode });

it("maps every documented refusal to a reason, and retries only what can pass", () => {
  for (const [code, subcode, reason, retry] of [
    [190, 463, "token_invalid", false],
    [10, undefined, "permission_denied", false],
    [200, 2534041, "permission_denied", false],
    [10, 2534022, "reply_window_expired", false],
    [10, 2018300, "handled_by_other_app", false],
    [100, 2534025, "comment_not_eligible", false],
    [100, 33, "comment_not_found", false],
    [100, 2534015, "unsupported_message", false],
    [100, undefined, "invalid_request", false],
    [551, undefined, "recipient_unavailable", false],
    [4, undefined, "rate_limited", true],
    [613, 2534040, "rate_limited", true],
    [80002, undefined, "rate_limited", true],
    [368, undefined, "blocked_by_meta", true],
    [2, undefined, "meta_server_error", true],
    [9999, undefined, "refused_by_meta", false],
  ] as const) {
    expect([code, subcode, explain(error(code, subcode))]).toEqual([
      code,
      subcode,
      expect.objectContaining({ code: reason, retry }),
    ]);
  }
  expect(explain(new MetaNoAnswerError("x"))).toMatchObject({ code: "meta_unreachable" });
});

it("pauses for the time Meta gives", () => {
  expect(explain(error(4)).pauseMinutes).toBe(15);
  const limited = new MetaApiError({
    httpStatus: 400,
    message: "",
    code: 4,
    retryAfterMinutes: 42,
  });
  expect(explain(limited).pauseMinutes).toBe(42);
  expect(explain(error(undefined, undefined, 429)).code).toBe("rate_limited");
});

describe("after sending", () => {
  it("only a clear refusal proves that nothing was sent", () => {
    for (const unclear of [
      new MetaNoAnswerError("timeout"),
      new Error("other"),
      error(1),
      error(2),
      error(undefined, undefined, 503),
    ]) {
      expect(isUnclear(unclear)).toBe(true);
    }
    for (const clear of [error(100), error(190), error(10), error(4, undefined, 503)]) {
      expect(isUnclear(clear)).toBe(false);
    }
  });
});

it("doesn't blame the connection's permissions for a closed messaging window", () => {
  expect(classify(error(10))).toBe("permission_denied");
  expect(classify(error(10, 2534022))).toBe("unreachable");
});
