"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { AutomationSwitch } from "@/components/automations/automation-switch";
import { KeywordChips } from "@/components/automations/keyword-chips";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField, fieldMessageId } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { TEMPLATE_VARIABLES, type TemplateVariable } from "@/lib/automations/template";
import { SUPPORTED_CURRENCIES } from "@/lib/constants/domain";
import {
  purgeExpiredEventDataAction,
  saveAutomationDefaultsAction,
  saveBrandSettingsAction,
  saveCatalogSettingsAction,
  saveRetentionSettingsAction,
  saveWhatsappSettingsAction,
} from "@/lib/settings/actions";
import { callAction } from "@/lib/utils/call-action";
import { uniqueKeywords } from "@/lib/utils/keywords";
import {
  automationDefaultsSchema,
  brandSettingsSchema,
  catalogSettingsSchema,
  retentionSettingsSchema,
  whatsappSettingsSchema,
  type AutomationDefaultsInput,
  type BrandSettingsInput,
  type CatalogSettingsInput,
  type RetentionSettingsInput,
  type WhatsappSettingsInput,
} from "@/lib/validations/settings";
import type { AdminSettings, RetentionPreview } from "@/services/settings.service";

export function BrandSettingsForm({ settings }: { settings: AdminSettings }) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors },
  } = useForm<BrandSettingsInput>({
    resolver: zodResolver(brandSettingsSchema) as never,
    defaultValues: {
      brandName: settings.brandName,
      brandLogoUrl: settings.brandLogoUrl,
      tagline: settings.tagline,
    },
  });
  const logoUrl = useWatch({ control, name: "brandLogoUrl" });

  const onSubmit = handleSubmit(async (values) => {
    setSubmitting(true);
    const result = await callAction(() => saveBrandSettingsAction(values));
    setSubmitting(false);
    if (!result.ok) {
      for (const [k, msgs] of Object.entries(result.fieldErrors ?? {})) {
        if (msgs?.[0]) setError(k as keyof BrandSettingsInput, { message: msgs[0] });
      }
      toast.error(result.error);
      return;
    }
    toast.success(result.message);
    router.refresh();
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <FormField label="Brand name" htmlFor="brandName" error={errors.brandName?.message} required>
        <Input
          id="brandName"
          maxLength={80}
          aria-describedby={fieldMessageId("brandName")}
          {...register("brandName")}
        />
      </FormField>
      <FormField
        label="Brand logo URL"
        htmlFor="brandLogoUrl"
        error={errors.brandLogoUrl?.message}
        hint="Optional https:// or /path image. Leave empty to use the default DK mark."
      >
        <div className="flex items-center gap-3">
          <Input
            id="brandLogoUrl"
            placeholder="https://example.com/logo.png"
            maxLength={500}
            aria-describedby={fieldMessageId("brandLogoUrl")}
            {...register("brandLogoUrl")}
          />
          {logoUrl && (logoUrl.startsWith("https://") || logoUrl.startsWith("/")) ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={logoUrl}
              alt="Logo preview"
              className="size-10 shrink-0 rounded-lg border bg-white object-contain p-1"
            />
          ) : null}
        </div>
      </FormField>
      <FormField label="Tagline" htmlFor="tagline" error={errors.tagline?.message}>
        <Input
          id="tagline"
          maxLength={200}
          aria-describedby={fieldMessageId("tagline")}
          {...register("tagline")}
        />
      </FormField>
      <Button type="submit" variant="secondary" loading={submitting} className="self-start">
        Save brand settings
      </Button>
    </form>
  );
}

export function CatalogDefaultsForm({ settings }: { settings: AdminSettings }) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<CatalogSettingsInput>({
    resolver: zodResolver(catalogSettingsSchema) as never,
    defaultValues: {
      defaultCurrency: settings.defaultCurrency,
      priceVerificationIntervalDays: settings.priceVerificationIntervalDays,
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    setSubmitting(true);
    const result = await callAction(() => saveCatalogSettingsAction(values));
    setSubmitting(false);
    if (!result.ok) {
      for (const [k, msgs] of Object.entries(result.fieldErrors ?? {})) {
        if (msgs?.[0]) setError(k as keyof CatalogSettingsInput, { message: msgs[0] });
      }
      toast.error(result.error);
      return;
    }
    toast.success(result.message);
    router.refresh();
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Default currency"
          htmlFor="defaultCurrency"
          error={errors.defaultCurrency?.message}
          hint="Applied when creating new products."
        >
          <Select
            id="defaultCurrency"
            aria-describedby={fieldMessageId("defaultCurrency")}
            {...register("defaultCurrency")}
            options={SUPPORTED_CURRENCIES.map((c) => ({ value: c, label: c }))}
          />
        </FormField>
        <FormField
          label="Price verification reminder (days)"
          htmlFor="priceVerificationIntervalDays"
          error={errors.priceVerificationIntervalDays?.message}
          hint="Flags manual prices older than this many days."
        >
          <Input
            id="priceVerificationIntervalDays"
            type="number"
            min={1}
            max={365}
            aria-describedby={fieldMessageId("priceVerificationIntervalDays")}
            {...register("priceVerificationIntervalDays")}
          />
        </FormField>
      </div>
      <Button type="submit" variant="secondary" loading={submitting} className="self-start">
        Save catalog defaults
      </Button>
    </form>
  );
}

export function AutomationDefaultsForm({ settings }: { settings: AdminSettings }) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors },
  } = useForm<AutomationDefaultsInput>({
    resolver: zodResolver(automationDefaultsSchema) as never,
    defaultValues: {
      defaultKeywords: settings.defaultKeywords.map((k) => k.toUpperCase()).join(", "),
      defaultPrivateReplyTemplate: settings.defaultPrivateReplyTemplate,
      defaultAffiliateDisclosure: settings.defaultAffiliateDisclosure,
    },
  });
  const kwRaw = useWatch({ control, name: "defaultKeywords" }) ?? "";
  const keywords = uniqueKeywords(String(kwRaw).split(/[,\n]/));

  const onSubmit = handleSubmit(async (values) => {
    setSubmitting(true);
    const result = await callAction(() => saveAutomationDefaultsAction(values));
    setSubmitting(false);
    if (!result.ok) {
      for (const [k, msgs] of Object.entries(result.fieldErrors ?? {})) {
        if (msgs?.[0]) setError(k as keyof AutomationDefaultsInput, { message: msgs[0] });
      }
      toast.error(result.error);
      return;
    }
    toast.success(result.message);
    router.refresh();
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <FormField
        label="Default trigger keywords"
        htmlFor="defaultKeywords"
        error={errors.defaultKeywords?.message}
        hint="Comma-separated. Pre-filled when creating a new automation."
        required
      >
        <Input
          id="defaultKeywords"
          placeholder="LINK, PRICE, BUY"
          aria-describedby={fieldMessageId("defaultKeywords")}
          {...register("defaultKeywords")}
        />
      </FormField>
      <KeywordChips keywords={keywords} />
      <FormField
        label="Default private reply template"
        htmlFor="defaultPrivateReplyTemplate"
        error={errors.defaultPrivateReplyTemplate?.message}
        hint={`Supported variables: ${(Object.keys(TEMPLATE_VARIABLES) as TemplateVariable[]).map((v) => `{{${v}}}`).join(", ")}`}
        required
      >
        <Textarea
          id="defaultPrivateReplyTemplate"
          rows={5}
          aria-describedby={fieldMessageId("defaultPrivateReplyTemplate")}
          {...register("defaultPrivateReplyTemplate")}
        />
      </FormField>
      <FormField
        label="Default affiliate disclosure"
        htmlFor="defaultAffiliateDisclosure"
        error={errors.defaultAffiliateDisclosure?.message}
        hint="Used in manual WhatsApp sharing and as the reference disclosure."
        required
      >
        <Input
          id="defaultAffiliateDisclosure"
          maxLength={250}
          aria-describedby={fieldMessageId("defaultAffiliateDisclosure")}
          {...register("defaultAffiliateDisclosure")}
        />
      </FormField>
      <Button type="submit" variant="secondary" loading={submitting} className="self-start">
        Save automation defaults
      </Button>
    </form>
  );
}

export function GlobalAutomationSection({ enabled }: { enabled: boolean }) {
  return (
    <div className="flex flex-col gap-3">
      <AutomationSwitch on={enabled} />
      <p className="text-xs text-muted">
        Switching off immediately pauses all automations and cancels waiting replies. Switching on
        requires the Instagram test workflow to succeed first.
      </p>
    </div>
  );
}

export function WhatsappSettingsForm({ settings }: { settings: AdminSettings }) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<WhatsappSettingsInput>({
    resolver: zodResolver(whatsappSettingsSchema) as never,
    defaultValues: {
      whatsappChannelUrl: settings.whatsappChannelUrl,
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    setSubmitting(true);
    const result = await callAction(() => saveWhatsappSettingsAction(values));
    setSubmitting(false);
    if (!result.ok) {
      for (const [k, msgs] of Object.entries(result.fieldErrors ?? {})) {
        if (msgs?.[0]) setError(k as keyof WhatsappSettingsInput, { message: msgs[0] });
      }
      toast.error(result.error);
      return;
    }
    toast.success(result.message);
    router.refresh();
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <FormField
        label="WhatsApp channel URL"
        htmlFor="whatsappChannelUrl"
        error={errors.whatsappChannelUrl?.message}
        hint="Optional https:// link to your WhatsApp Channel for quick access during manual sharing."
      >
        <Input
          id="whatsappChannelUrl"
          type="url"
          placeholder="https://whatsapp.com/channel/..."
          maxLength={500}
          aria-describedby={fieldMessageId("whatsappChannelUrl")}
          {...register("whatsappChannelUrl")}
        />
      </FormField>
      <Button type="submit" variant="secondary" loading={submitting} className="self-start">
        Save WhatsApp channel
      </Button>
    </form>
  );
}

export function RetentionSettingsForm({
  settings,
  preview,
}: {
  settings: AdminSettings;
  preview: RetentionPreview;
}) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [purging, startPurge] = useTransition();
  const [confirmPurge, setConfirmPurge] = useState(false);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<RetentionSettingsInput>({
    resolver: zodResolver(retentionSettingsSchema) as never,
    defaultValues: {
      webhooksRetentionDays: settings.webhooksRetentionDays,
      messagesRetentionDays: settings.messagesRetentionDays,
      auditRetentionDays: settings.auditRetentionDays,
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    setSubmitting(true);
    const result = await callAction(() => saveRetentionSettingsAction(values));
    setSubmitting(false);
    if (!result.ok) {
      for (const [k, msgs] of Object.entries(result.fieldErrors ?? {})) {
        if (msgs?.[0]) setError(k as keyof RetentionSettingsInput, { message: msgs[0] });
      }
      toast.error(result.error);
      return;
    }
    toast.success(result.message);
    router.refresh();
  });

  const totalExpired =
    preview.expiredWebhookEvents +
    preview.expiredMessageLogs +
    preview.expiredMessageJobs +
    preview.expiredAuditLogs;

  function runPurge() {
    startPurge(async () => {
      const result = await callAction(() => purgeExpiredEventDataAction());
      setConfirmPurge(false);
      if (!result.ok) return void toast.error(result.error);
      toast.success(result.message);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <FormField
            label="Webhook events (days)"
            htmlFor="webhooksRetentionDays"
            error={errors.webhooksRetentionDays?.message}
            hint="Min 2 days."
          >
            <Input
              id="webhooksRetentionDays"
              type="number"
              min={2}
              max={3650}
              aria-describedby={fieldMessageId("webhooksRetentionDays")}
              {...register("webhooksRetentionDays")}
            />
          </FormField>
          <FormField
            label="Message logs & jobs (days)"
            htmlFor="messagesRetentionDays"
            error={errors.messagesRetentionDays?.message}
            hint="Min 14 days."
          >
            <Input
              id="messagesRetentionDays"
              type="number"
              min={14}
              max={3650}
              aria-describedby={fieldMessageId("messagesRetentionDays")}
              {...register("messagesRetentionDays")}
            />
          </FormField>
          <FormField
            label="Audit logs (days)"
            htmlFor="auditRetentionDays"
            error={errors.auditRetentionDays?.message}
            hint="Min 30 days."
          >
            <Input
              id="auditRetentionDays"
              type="number"
              min={30}
              max={3650}
              aria-describedby={fieldMessageId("auditRetentionDays")}
              {...register("auditRetentionDays")}
            />
          </FormField>
        </div>
        <Button type="submit" variant="secondary" loading={submitting} className="self-start">
          Save retention policy
        </Button>
      </form>

      <div className="flex flex-col gap-3 border-t pt-4">
        <Alert tone="info" title="Customer data & metrics preservation">
          Purging removes raw webhook payloads and old message logs after the configured retention
          window. Hourly aggregate counts are preserved without customer identifiers, and{" "}
          <strong>uncertain</strong> messages waiting for your review are never deleted.
        </Alert>
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <p className="text-muted">
            Eligible for cleanup right now:{" "}
            <strong className="text-foreground">{preview.expiredWebhookEvents}</strong> webhook
            events, <strong className="text-foreground">{preview.expiredMessageLogs}</strong>{" "}
            message logs, <strong className="text-foreground">{preview.expiredMessageJobs}</strong>{" "}
            completed jobs, <strong className="text-foreground">{preview.expiredAuditLogs}</strong>{" "}
            audit entries.
          </p>
          <Button
            variant="danger"
            size="sm"
            disabled={totalExpired === 0 || purging}
            onClick={() => setConfirmPurge(true)}
          >
            <Trash2 className="size-4" aria-hidden />
            Delete expired data ({totalExpired})
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={confirmPurge}
        onClose={() => setConfirmPurge(false)}
        onConfirm={runPurge}
        loading={purging}
        tone="danger"
        title="Delete expired event data?"
        description={`Deletes ${preview.expiredWebhookEvents} webhook events, ${preview.expiredMessageLogs} message logs, ${preview.expiredMessageJobs} completed jobs, and ${preview.expiredAuditLogs} audit entries older than your retention settings.`}
        confirmLabel="Delete expired data"
      />
    </div>
  );
}

