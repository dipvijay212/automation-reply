"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, MailCheck } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";

import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { FormField, fieldMessageId } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { requestPasswordReset } from "@/lib/auth/actions";
import { routes } from "@/lib/constants/routes";
import { callAction } from "@/lib/utils/call-action";
import { forgotPasswordSchema, type ForgotPasswordInput } from "@/lib/validations/auth";

export function ForgotPasswordForm() {
  const [pending, startTransition] = useTransition();
  const [formError, setFormError] = useState<string | null>(null);
  const [sentMessage, setSentMessage] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    getValues,
    formState: { errors },
  } = useForm<ForgotPasswordInput>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: "" },
  });

  const onSubmit = handleSubmit((values) => {
    setFormError(null);
    startTransition(async () => {
      const result = await callAction(() => requestPasswordReset(values));
      if (result.ok) {
        setSentMessage(result.message ?? "Check your email.");
        return;
      }
      const emailError = result.fieldErrors?.email?.[0];
      if (emailError) setError("email", { message: emailError });
      setFormError(result.error);
    });
  });

  if (sentMessage) {
    return (
      <div className="flex flex-col items-center gap-4 text-center" role="status">
        <span className="flex size-12 items-center justify-center rounded-full bg-brand-soft text-brand">
          <MailCheck className="size-6" aria-hidden />
        </span>
        <div className="space-y-1">
          <h2 className="text-lg font-semibold">Check your email</h2>
          <p className="text-sm text-muted">{sentMessage}</p>
          <p className="text-sm text-muted">
            Sent to <span className="font-medium text-foreground">{getValues("email")}</span>. Open
            the link in this browser.
          </p>
        </div>
        <div className="flex w-full flex-col gap-2">
          <Button variant="secondary" onClick={() => setSentMessage(null)}>
            Use a different email
          </Button>
          <Link href={routes.login} className={buttonVariants({ variant: "ghost" })}>
            <ArrowLeft className="size-4" aria-hidden />
            Back to sign in
          </Link>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" aria-busy={pending}>
      {formError ? <Alert tone="danger" title={formError} /> : null}
      <FormField label="Admin email" htmlFor="email" error={errors.email?.message}>
        <Input
          id="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          autoFocus
          disabled={pending}
          aria-invalid={errors.email ? true : undefined}
          aria-describedby={errors.email ? fieldMessageId("email") : undefined}
          {...register("email")}
        />
      </FormField>
      <Button type="submit" size="lg" loading={pending} className="w-full">
        {pending ? "Sending link…" : "Send reset link"}
      </Button>
      <Link href={routes.login} className={buttonVariants({ variant: "ghost" })}>
        <ArrowLeft className="size-4" aria-hidden />
        Back to sign in
      </Link>
    </form>
  );
}
