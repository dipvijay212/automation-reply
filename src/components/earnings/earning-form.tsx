"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition, type FormEvent } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { FormField, fieldMessageId } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import {
  AFFILIATE_NETWORK_LABELS,
  EARNING_STATUSES,
  EARNING_STATUS_LABELS,
} from "@/lib/constants/domain";
import { saveEarningAction } from "@/lib/earnings/actions";
import { callAction } from "@/lib/utils/call-action";
import type { EarningInput } from "@/lib/validations/earnings";
import type { AffiliateEarning } from "@/types/domain";

export function AddEarningButton({ today }: { today: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden />
        Add entry
      </Button>
      {open ? <EarningDialog today={today} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** Mount it to open it, so that every opening starts fresh. */
export function EarningDialog({
  earning,
  today,
  onClose,
}: {
  /** The entry to change. Omit to add one. */
  earning?: AffiliateEarning;
  today: string;
  onClose: () => void;
}) {
  const id = useId();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [errors, setErrors] = useState<Record<string, string[] | undefined>>({});
  const [values, setValues] = useState({
    earned_on: earning?.earned_on ?? today,
    affiliate_network: earning?.affiliate_network ?? "",
    status: earning?.status ?? "",
    amount: earning ? String(earning.amount) : "",
    reference: earning?.reference ?? "",
    note: earning?.note ?? "",
  });

  const field = (name: keyof typeof values) => ({
    id: `${id}-${name}`,
    value: values[name],
    onChange: (event: { target: { value: string } }) =>
      setValues((current) => ({ ...current, [name]: event.target.value })),
    "aria-invalid": errors[name] ? true : undefined,
    "aria-describedby": fieldMessageId(`${id}-${name}`),
  });
  const wrapper = (name: keyof typeof values) => ({
    htmlFor: `${id}-${name}`,
    error: errors[name]?.[0],
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    startTransition(async () => {
      // The server validates; unknown choices get its message.
      const result = await callAction(() => saveEarningAction(values as EarningInput, earning?.id));
      if (!result.ok) {
        setErrors(result.fieldErrors ?? {});
        if (!result.fieldErrors) toast.error(result.error);
        return;
      }
      toast.success(result.message);
      onClose();
      router.refresh();
    });
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={earning ? "Edit entry" : "Add entry"}
      description="Copy it from the program's own report."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form={`${id}-form`} loading={pending}>
            Save
          </Button>
        </>
      }
    >
      <form
        id={`${id}-form`}
        onSubmit={submit}
        noValidate
        className="grid gap-4 pt-1 sm:grid-cols-2"
      >
        <FormField label="Date" required {...wrapper("earned_on")}>
          <Input type="date" {...field("earned_on")} />
        </FormField>
        <FormField label="Program" required {...wrapper("affiliate_network")}>
          <Select
            {...field("affiliate_network")}
            placeholder="Choose…"
            options={Object.entries(AFFILIATE_NETWORK_LABELS).map(([value, label]) => ({
              value,
              label,
            }))}
          />
        </FormField>
        <FormField label="Status" required {...wrapper("status")}>
          <Select
            {...field("status")}
            placeholder="Choose…"
            options={EARNING_STATUSES.map((value) => ({
              value,
              label: EARNING_STATUS_LABELS[value],
            }))}
          />
        </FormField>
        <FormField
          label="Amount (₹)"
          required
          hint="Negative if the program took it back."
          {...wrapper("amount")}
        >
          <Input inputMode="text" autoComplete="off" {...field("amount")} />
        </FormField>
        <FormField
          label="Reference"
          hint="Optional. For example the report's transaction ID."
          className="sm:col-span-2"
          {...wrapper("reference")}
        >
          <Input autoComplete="off" maxLength={100} {...field("reference")} />
        </FormField>
        <FormField label="Note" className="sm:col-span-2" hint="Optional." {...wrapper("note")}>
          <Input autoComplete="off" maxLength={300} {...field("note")} />
        </FormField>
      </form>
    </Modal>
  );
}
