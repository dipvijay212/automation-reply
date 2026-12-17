import { describe, expect, it } from "vitest";

import {
  createRecoveryToken,
  RECOVERY_TTL_MS,
  verifyRecoveryToken,
} from "@/lib/auth/recovery-token";

const SECRET = "secret-a";
const USER = "11111111-1111-4111-8111-111111111111";
const NOW = 1_800_000_000_000;

describe("recovery token", () => {
  const { value } = createRecoveryToken(USER, SECRET, NOW);

  it("verifies for the same user before expiry", () => {
    expect(verifyRecoveryToken(value, USER, SECRET, NOW + 1000)).toBe(true);
  });

  it("is rejected after it expires", () => {
    expect(verifyRecoveryToken(value, USER, SECRET, NOW + RECOVERY_TTL_MS + 1)).toBe(false);
  });

  it("is bound to the user it was issued for", () => {
    expect(verifyRecoveryToken(value, "22222222-2222-4222-8222-222222222222", SECRET, NOW)).toBe(
      false,
    );
  });

  it("is rejected with a different secret", () => {
    expect(verifyRecoveryToken(value, USER, "secret-b", NOW)).toBe(false);
  });

  it("rejects a forged expiry (signature covers it)", () => {
    const [user, , signature] = value.split(".");
    const forged = `${user}.${NOW + 10 * RECOVERY_TTL_MS}.${signature}`;
    expect(verifyRecoveryToken(forged, USER, SECRET, NOW + 2 * RECOVERY_TTL_MS)).toBe(false);
  });

  it("rejects missing, malformed and tampered tokens", () => {
    expect(verifyRecoveryToken(undefined, USER, SECRET, NOW)).toBe(false);
    expect(verifyRecoveryToken("garbage", USER, SECRET, NOW)).toBe(false);
    expect(verifyRecoveryToken(`${value}00`, USER, SECRET, NOW)).toBe(false);
    expect(verifyRecoveryToken(`${USER}.${NOW + 60_000}.zz`, USER, SECRET, NOW)).toBe(false);
  });
});
