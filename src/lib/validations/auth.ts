import { z } from "zod";

const email = z
  .string()
  .trim()
  .min(1, "Enter your email address")
  .max(254, "Email address is too long")
  .pipe(z.email("Enter a valid email address"))
  .transform((value) => value.toLowerCase());

/**
 * Login does not enforce strength rules: those apply when a password is set,
 * and an existing password must always be accepted for verification.
 */
export const loginSchema = z.object({
  email,
  password: z.string().min(1, "Enter your password").max(128, "Password is too long"),
});
export type LoginInput = z.input<typeof loginSchema>;

export const forgotPasswordSchema = z.object({ email });
export type ForgotPasswordInput = z.input<typeof forgotPasswordSchema>;

/** Admin password policy. 72 is bcrypt's limit (Supabase Auth hashes with bcrypt). */
export const PASSWORD_RULES = [
  { id: "length", label: "At least 12 characters", test: (v: string) => v.length >= 12 },
  { id: "lower", label: "A lowercase letter", test: (v: string) => /[a-z]/.test(v) },
  { id: "upper", label: "An uppercase letter", test: (v: string) => /[A-Z]/.test(v) },
  { id: "number", label: "A number", test: (v: string) => /\d/.test(v) },
] as const;

export const newPasswordSchema = z
  .string()
  .max(72, "Password must be at most 72 characters")
  .superRefine((value, ctx) => {
    for (const rule of PASSWORD_RULES) {
      if (!rule.test(value)) {
        ctx.addIssue({ code: "custom", message: `Password needs: ${rule.label.toLowerCase()}` });
        return;
      }
    }
    if (new TextEncoder().encode(value).length > 72) {
      ctx.addIssue({ code: "custom", message: "Password is too long" });
    }
  });

export const resetPasswordSchema = z
  .object({
    password: newPasswordSchema,
    confirmPassword: z.string().min(1, "Confirm your new password"),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });
export type ResetPasswordInput = z.input<typeof resetPasswordSchema>;
