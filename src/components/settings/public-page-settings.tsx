"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition, type FormEvent } from "react";
import { toast } from "sonner";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField, fieldMessageId } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { Switch } from "@/components/ui/switch";
import { AFFILIATE_NETWORK_LABELS, RETAILER_LABELS, labelFor } from "@/lib/constants/domain";
import { savePublicPageContactAction, setPublicPageEnabledAction } from "@/lib/public-page/actions";
import { callAction } from "@/lib/utils/call-action";
import { programKey, type PublicProgram } from "@/lib/validations/shop";

/** Switches off at once. Switching on asks for a confirmation per program. */
export function PublicPageSwitch({
  enabled,
  programs,
  blockedReason,
}: {
  enabled: boolean;
  programs: PublicProgram[];
  /** Why the page can't be switched on yet. */
  blockedReason?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [confirmed, setConfirmed] = useState<string[]>([]);

  const change = (next: boolean) =>
    startTransition(async () => {
      const result = await callAction(() => setPublicPageEnabledAction(next, confirmed));
      setConfirming(false);
      if (result.ok) toast.success(result.message);
      else toast.error(result.error, { duration: 10_000 });
      router.refresh();
    });

  return (
    <>
      <Switch
        checked={enabled}
        disabled={pending || (!enabled && blockedReason !== undefined)}
        onCheckedChange={(next) => {
          if (!next) return change(false);
          setConfirmed([]);
          setConfirming(true);
        }}
        label={enabled ? "The public page is on" : "The public page is off"}
        description={
          enabled
            ? "Anyone can open it. Switching off hides every product, link and product image."
            : (blockedReason ?? "Visitors see “Page not found”.")
        }
      />
      <Modal
        open={confirming}
        onClose={() => setConfirming(false)}
        title="Switch the public page on?"
        description="Links from these programs will be public. Tick each one only if its current terms permit promotion on this website."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(false)} disabled={pending}>
              Cancel
            </Button>
            <Button
              onClick={() => change(true)}
              loading={pending}
              disabled={programs.some((program) => !confirmed.includes(programKey(program)))}
            >
              Switch on
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <fieldset className="flex flex-col gap-3">
            <legend className="sr-only">Programs that permit this page</legend>
            {programs.map((program) => {
              const key = programKey(program);
              return (
                <label key={key} className="flex cursor-pointer items-start gap-3 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 accent-brand"
                    checked={confirmed.includes(key)}
                    onChange={(event) =>
                      setConfirmed((current) =>
                        event.target.checked
                          ? [...current, key]
                          : current.filter((item) => item !== key),
                      )
                    }
                  />
                  <span>
                    {labelFor(AFFILIATE_NETWORK_LABELS, program.network)}, links to{" "}
                    {labelFor(RETAILER_LABELS, program.retailer)} ({program.links})
                  </span>
                </label>
              );
            })}
          </fieldset>
          {programs.some((program) => program.retailer === "amazon") ? (
            <Alert tone="warning" title="Amazon prices and images">
              Amazon limits how other sites may show its prices and product images. Check this too.
              You can leave a product&apos;s price empty.
            </Alert>
          ) : null}
        </div>
      </Modal>
    </>
  );
}

export function ContactEmailForm({ contactEmail }: { contactEmail: string }) {
  const id = useId();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [value, setValue] = useState(contactEmail);
  const [error, setError] = useState<string>();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    startTransition(async () => {
      const result = await callAction(() => savePublicPageContactAction(value));
      setError(result.ok ? undefined : result.error);
      if (!result.ok) return;
      toast.success(result.message);
      router.refresh();
    });
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      <FormField
        label="Contact email"
        htmlFor={id}
        error={error}
        hint="Public: shown in the footer and the privacy policy."
      >
        <Input
          id={id}
          type="email"
          autoComplete="email"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={fieldMessageId(id)}
        />
      </FormField>
      <Button type="submit" variant="secondary" loading={pending} className="self-start">
        Save email
      </Button>
    </form>
  );
}
