import { describe, expect, it } from "vitest";

import { resolveAuthStatus } from "@/lib/auth/status";

const ADMIN_EMAIL = "admin@dealkhoj.test";

describe("resolveAuthStatus (authorization decision)", () => {
  it("treats a missing user as anonymous", () => {
    expect(resolveAuthStatus({ userId: null })).toEqual({ kind: "anonymous" });
  });

  it("grants admin only with the allowed email AND the admin role", () => {
    expect(
      resolveAuthStatus({
        userId: "u1",
        email: ADMIN_EMAIL,
        role: "admin",
        adminEmail: ADMIN_EMAIL,
      }),
    ).toEqual({ kind: "admin", session: { userId: "u1", email: ADMIN_EMAIL } });
  });

  it("compares emails case-insensitively", () => {
    const status = resolveAuthStatus({
      userId: "u1",
      email: "Admin@DealKhoj.Test",
      role: "admin",
      adminEmail: ADMIN_EMAIL,
    });
    expect(status.kind).toBe("admin");
  });

  it("forbids the admin email without the admin role (role not provisioned)", () => {
    expect(
      resolveAuthStatus({
        userId: "u1",
        email: ADMIN_EMAIL,
        role: "viewer",
        adminEmail: ADMIN_EMAIL,
      }),
    ).toMatchObject({ kind: "forbidden", reason: "role_not_admin" });
  });

  it("forbids an admin-role user whose email is not allowlisted", () => {
    expect(
      resolveAuthStatus({
        userId: "u2",
        email: "other@x.test",
        role: "admin",
        adminEmail: ADMIN_EMAIL,
      }),
    ).toMatchObject({ kind: "forbidden", reason: "email_not_allowed" });
  });

  it("forbids users with no email or no profile", () => {
    expect(
      resolveAuthStatus({ userId: "u3", email: null, role: "admin", adminEmail: ADMIN_EMAIL }).kind,
    ).toBe("forbidden");
    expect(
      resolveAuthStatus({ userId: "u3", email: ADMIN_EMAIL, role: null, adminEmail: ADMIN_EMAIL })
        .kind,
    ).toBe("forbidden");
  });
});
