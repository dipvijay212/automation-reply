import { describe, expect, it } from "vitest";

import { INSTAGRAM_PERMISSIONS } from "@/lib/constants/domain";
import { connectionState, daysUntilExpiry } from "@/lib/instagram/connection-state";

const NOW = new Date("2026-12-17T10:00:00Z");
const healthy = {
  is_active: true,
  health: "ok",
  permission_error: null,
  permissions: [...INSTAGRAM_PERMISSIONS],
  last_checked_at: "2026-12-17T00:00:00Z",
  token_expires_at: "2027-02-01T00:00:00Z",
};

describe("connectionState", () => {
  it.each([
    ["connected", true, {}],
    ["disconnected", false, { is_active: false }],
    ["expired", false, { token_expires_at: "2026-12-17T09:59:00Z" }],
    ["expired", false, { token_expires_at: null }],
    ["revoked", false, { health: "token_invalid" }],
    ["missing_permissions", false, { permissions: ["instagram_business_basic"] }],
    ["permission_problem", true, { permission_error: "Refused" }],
    ["permission_problem", true, { health: "permission_denied" }],
    ["unverified", true, { health: "unreachable" }],
    ["unverified", true, { last_checked_at: "2026-12-15T09:00:00Z" }],
    ["unverified", true, { last_checked_at: null }],
  ])("is %s (usable: %s) for %o", (state, usable, change) => {
    expect(connectionState({ ...healthy, ...change }, NOW)).toEqual({ state, usable });
  });

  it("is disconnected without an account", () => {
    expect(connectionState(null, NOW).state).toBe("disconnected");
  });
});

it("counts whole days until expiry", () => {
  expect(daysUntilExpiry("2026-12-18T09:00:00Z", NOW)).toBe(0);
  expect(daysUntilExpiry("2026-12-31T10:00:00Z", NOW)).toBe(14);
  expect(daysUntilExpiry(null, NOW)).toBeNull();
});
