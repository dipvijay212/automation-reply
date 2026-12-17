import { describe, expect, it } from "vitest";

import { forgotPasswordSchema, loginSchema, resetPasswordSchema } from "@/lib/validations/auth";

describe("loginSchema", () => {
  it("normalises the email", () => {
    const result = loginSchema.parse({ email: "  Admin@DealKhoj.TEST ", password: "x" });
    expect(result.email).toBe("admin@dealkhoj.test");
  });

  it("rejects invalid email and empty password", () => {
    const result = loginSchema.safeParse({ email: "not-an-email", password: "" });
    expect(result.success).toBe(false);
    const fields = result.error!.issues.map((issue) => issue.path[0]);
    expect(fields).toEqual(expect.arrayContaining(["email", "password"]));
  });

  it("accepts any existing password length (strength is enforced on reset, not login)", () => {
    expect(loginSchema.safeParse({ email: "a@b.co", password: "short" }).success).toBe(true);
  });
});

describe("forgotPasswordSchema", () => {
  it("requires a valid email", () => {
    expect(forgotPasswordSchema.safeParse({ email: "" }).success).toBe(false);
    expect(forgotPasswordSchema.safeParse({ email: "a@b.co" }).success).toBe(true);
  });
});

describe("resetPasswordSchema", () => {
  const strong = "Correct-Horse-42";

  it("accepts a strong matching password", () => {
    expect(
      resetPasswordSchema.safeParse({ password: strong, confirmPassword: strong }).success,
    ).toBe(true);
  });

  it.each([
    ["too short", "Short1a"],
    ["no uppercase", "lowercase-only-123"],
    ["no lowercase", "UPPERCASE-ONLY-123"],
    ["no number", "No-Numbers-Here-At-All"],
    ["over 72 characters", `Aa1${"x".repeat(70)}`],
  ])("rejects a weak password: %s", (_label, password) => {
    expect(resetPasswordSchema.safeParse({ password, confirmPassword: password }).success).toBe(
      false,
    );
  });

  it("rejects passwords over 72 bytes even when under 72 characters", () => {
    const password = `Aa1${"é".repeat(40)}`; // 43 chars, 83 bytes
    expect(resetPasswordSchema.safeParse({ password, confirmPassword: password }).success).toBe(
      false,
    );
  });

  it("requires the confirmation to match", () => {
    const result = resetPasswordSchema.safeParse({
      password: strong,
      confirmPassword: `${strong}!`,
    });
    expect(result.success).toBe(false);
    expect(result.error!.issues[0]!.path).toEqual(["confirmPassword"]);
  });
});
