"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Check, X } from "lucide-react";
import { useState, useTransition } from "react";
import { useForm, useWatch } from "react-hook-form";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField, fieldMessageId } from "@/components/ui/form-field";
import { PasswordInput } from "@/components/ui/password-input";
import { resetPassword } from "@/lib/auth/actions";
import { cn } from "@/lib/utils/cn";
import { callAction } from "@/lib/utils/call-action";
import {
  PASSWORD_RULES,
  resetPasswordSchema,
  type ResetPasswordInput,
} from "@/lib/validations/auth";

export function ResetPasswordForm() {
  const [pending, startTransition] = useTransition();
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors },
  } = useForm<ResetPasswordInput>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { password: "", confirmPassword: "" },
  });
  const password = useWatch({ control, name: "password" }) ?? "";

  const onSubmit = handleSubmit((values) => {
    setFormError(null);
    startTransition(async () => {
      // On success the action signs out everywhere and redirects to /login.
      const result = await callAction(() => resetPassword(values));
      if (result.ok) return;
      for (const [field, messages] of Object.entries(result.fieldErrors ?? {})) {
        const message = messages?.[0];
        if (message && (field === "password" || field === "confirmPassword")) {
          setError(field, { message });
        }
      }
      setFormError(result.error);
    });
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" aria-busy={pending}>
      {formError ? <Alert tone="danger" title={formError} /> : null}

      <FormField label="New password" htmlFor="password" error={errors.password?.message}>
        <PasswordInput
          id="password"
          autoComplete="new-password"
          autoFocus
          disabled={pending}
          aria-invalid={errors.password ? true : undefined}
          aria-describedby={cn("password-rules", errors.password && fieldMessageId("password"))}
          {...register("password")}
        />
      </FormField>

      <ul
        id="password-rules"
        className="grid gap-1.5 text-xs sm:grid-cols-2"
        aria-label="Password requirements"
      >
        {PASSWORD_RULES.map((rule) => {
          const met = rule.test(password);
          return (
            <li
              key={rule.id}
              className={cn("flex items-center gap-1.5", met ? "text-success" : "text-muted")}
            >
              {met ? (
                <Check className="size-3.5" aria-hidden />
              ) : (
                <X className="size-3.5" aria-hidden />
              )}
              {rule.label}
              <span className="sr-only">{met ? "(met)" : "(not met)"}</span>
            </li>
          );
        })}
      </ul>

      <FormField
        label="Confirm new password"
        htmlFor="confirmPassword"
        error={errors.confirmPassword?.message}
      >
        <PasswordInput
          id="confirmPassword"
          autoComplete="new-password"
          disabled={pending}
          aria-invalid={errors.confirmPassword ? true : undefined}
          aria-describedby={errors.confirmPassword ? fieldMessageId("confirmPassword") : undefined}
          {...register("confirmPassword")}
        />
      </FormField>

      <Button type="submit" size="lg" loading={pending} className="mt-1 w-full">
        {pending ? "Updating password…" : "Update password"}
      </Button>
      <p className="text-center text-xs text-muted">
        You will be signed out of every device and asked to sign in again.
      </p>
    </form>
  );
}
