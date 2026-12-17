"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField, fieldMessageId } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { signIn } from "@/lib/auth/actions";
import { routes } from "@/lib/constants/routes";
import { callAction } from "@/lib/utils/call-action";
import { loginSchema, type LoginInput } from "@/lib/validations/auth";

/**
 * Prerendered as static HTML. `?next=` is read at submit time (not with
 * useSearchParams) so the form doesn't need a Suspense fallback.
 */
export function LoginForm() {
  const [pending, startTransition] = useTransition();
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    setFocus,
    resetField,
    formState: { errors },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  });

  const onSubmit = handleSubmit((values) => {
    setFormError(null);
    startTransition(async () => {
      // On success the action redirects, so only failures return here.
      const next = new URLSearchParams(window.location.search).get("next") ?? undefined;
      const result = await callAction(() => signIn(values, next));
      if (result.ok) return;

      for (const [field, messages] of Object.entries(result.fieldErrors ?? {})) {
        const message = messages?.[0];
        if (message && (field === "email" || field === "password")) setError(field, { message });
      }
      setFormError(result.error);
      resetField("password");
      setFocus("password");
    });
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" aria-busy={pending}>
      {formError ? <Alert tone="danger" title={formError} /> : null}

      <FormField label="Email" htmlFor="email" error={errors.email?.message}>
        <Input
          id="email"
          type="email"
          autoComplete="username"
          inputMode="email"
          autoFocus
          disabled={pending}
          aria-invalid={errors.email ? true : undefined}
          aria-describedby={errors.email ? fieldMessageId("email") : undefined}
          {...register("email")}
        />
      </FormField>

      <div className="flex flex-col gap-1.5">
        <FormField label="Password" htmlFor="password" error={errors.password?.message}>
          <PasswordInput
            id="password"
            autoComplete="current-password"
            disabled={pending}
            aria-invalid={errors.password ? true : undefined}
            aria-describedby={errors.password ? fieldMessageId("password") : undefined}
            {...register("password")}
          />
        </FormField>
        <Link
          href={routes.forgotPassword}
          className="self-end rounded text-sm font-medium text-brand hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          Forgot password?
        </Link>
      </div>

      <Button type="submit" size="lg" loading={pending} className="mt-1 w-full">
        {pending ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}
