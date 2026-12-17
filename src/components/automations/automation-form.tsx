"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { PageSection } from "@/components/layout/page-container";
import { useWarnBeforeUnload } from "@/components/products/product-image-manager";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { FormField, fieldMessageId } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { saveAutomationAction } from "@/lib/automations/actions";
import { checkAutomation, dmBlocker } from "@/lib/automations/checks";
import { reelLabel } from "@/lib/automations/form-state";
import { TEMPLATE_VARIABLES, type TemplateVariable } from "@/lib/automations/template";
import { MATCH_MODE_LABELS, RETAILER_LABELS, labelFor } from "@/lib/constants/domain";
import { routes } from "@/lib/constants/routes";
import { callAction } from "@/lib/utils/call-action";
import { formatDate } from "@/lib/utils/format";
import { uniqueKeywords } from "@/lib/utils/keywords";
import {
  automationFormSchema,
  type AutomationFormState,
  type AutomationFormValues,
} from "@/lib/validations/automations";
import type { AutomationOptions } from "@/services/automations.service";

import { AutomationChecks } from "./automation-checks";
import { KeywordChips } from "./keyword-chips";
import { MessagePreview } from "./message-preview";

const MATCH_HINTS: Record<string, string> = {
  contains_word: "“Send LINK please” matches LINK. “Links” doesn't.",
  exact: "The whole comment must be the keyword.",
  contains: "Any comment with these letters matches, also inside other words.",
};
type TemplateField = "publicReplyTemplate" | "privateReplyTemplate";

export function AutomationForm({
  automationId,
  defaultValues,
  options,
}: {
  /** Null for a new automation. */
  automationId: string | null;
  defaultValues: AutomationFormState;
  options: AutomationOptions;
}) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const templates = useRef<Partial<Record<TemplateField, HTMLTextAreaElement | null>>>({});
  const {
    register,
    handleSubmit,
    getValues,
    setValue,
    setError,
    control,
    formState: { errors, isDirty },
  } = useForm<AutomationFormState, unknown, AutomationFormValues>({
    resolver: zodResolver(automationFormSchema),
    defaultValues,
    mode: "onTouched",
  });
  const values = useWatch({ control }) as AutomationFormState;
  useWarnBeforeUnload(isDirty && !submitting);

  const reel = options.reels.find((r) => r.id === values.reelId) ?? null;
  const product = options.products.find((p) => p.id === values.productId) ?? null;
  const links = options.links.filter((l) => l.product_id === values.productId);
  const link = links.find((l) => l.id === values.affiliateLinkId) ?? null;
  const blocker = link ? dmBlocker(link) : null;
  const keywords = uniqueKeywords(values.keywords.split(/[,\n]/));
  const publicReply = values.publicReplyEnabled ? values.publicReplyTemplate : null;
  const check = checkAutomation(
    {
      keywords,
      matchMode: values.matchMode,
      publicReply,
      privateReply: values.privateReplyTemplate,
    },
    { reel, product, link, others: options.active },
  );

  const field = (name: keyof AutomationFormState) => ({
    id: name,
    "aria-invalid": errors[name] ? true : undefined,
    "aria-describedby": fieldMessageId(name),
    disabled: submitting,
  });

  /** One usable link is the obvious choice; otherwise the admin picks. */
  function chooseProduct(productId: string) {
    setValue("productId", productId, { shouldDirty: true, shouldValidate: true });
    const usable = options.links.filter((l) => l.product_id === productId && !dmBlocker(l));
    setValue("affiliateLinkId", usable.length === 1 ? usable[0]!.id : "", { shouldDirty: true });
  }

  function chooseReel(reelId: string) {
    setValue("reelId", reelId, { shouldDirty: true, shouldValidate: true });
    const linked = options.reels.find((r) => r.id === reelId)?.product_id;
    if (linked && !values.productId && options.products.some((p) => p.id === linked)) {
      chooseProduct(linked);
    }
  }

  function insertVariable(name: TemplateField, variable: TemplateVariable) {
    const element = templates.current[name];
    const text = getValues(name);
    const start = element?.selectionStart ?? text.length;
    const token = `{{${variable}}}`;
    setValue(name, text.slice(0, start) + token + text.slice(element?.selectionEnd ?? start), {
      shouldDirty: true,
      shouldValidate: true,
    });
    requestAnimationFrame(() => {
      element?.focus();
      element?.setSelectionRange(start + token.length, start + token.length);
    });
  }

  const templateInput = (name: TemplateField, rows: number) => {
    const { ref, ...registered } = register(name);
    return (
      <>
        <Textarea
          {...field(name)}
          {...registered}
          disabled={submitting}
          rows={rows}
          ref={(element) => {
            ref(element);
            templates.current[name] = element;
          }}
        />
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Insert a variable">
          {(Object.keys(TEMPLATE_VARIABLES) as TemplateVariable[])
            .filter((v) => name === "privateReplyTemplate" || v !== "affiliate_url")
            .map((variable) => (
              <Button
                key={variable}
                variant="secondary"
                size="sm"
                disabled={submitting}
                onClick={() => insertVariable(name, variable)}
              >
                {TEMPLATE_VARIABLES[variable]}
              </Button>
            ))}
        </div>
      </>
    );
  };

  const onSubmit = handleSubmit(async () => {
    setFormError(null);
    if (values.isActive && check.errors.length > 0) {
      setFormError("This automation can't be active yet. Fix the fields or switch it off.");
      for (const { field: name, message } of check.errors) setError(name, { message });
      return;
    }
    setSubmitting(true);
    const result = await callAction(() => saveAutomationAction(automationId, getValues()));
    if (!result.ok) {
      setSubmitting(false);
      setFormError(result.error);
      for (const [name, messages] of Object.entries(result.fieldErrors ?? {})) {
        if (messages?.[0] && name in defaultValues) {
          setError(name as keyof AutomationFormState, { message: messages.join(". ") });
        }
      }
      return;
    }
    toast.success(result.message);
    router.push(routes.admin.automation(result.data.id));
    router.refresh();
  });

  return (
    <form onSubmit={onSubmit} noValidate aria-busy={submitting} className="flex flex-col gap-6">
      {formError ? <Alert tone="danger" title={formError} /> : null}
      <div className="grid items-start gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          <PageSection title="Reel and product" contentClassName="flex flex-col gap-4">
            <FormField
              label="Automation name"
              htmlFor="name"
              error={errors.name?.message}
              hint="Only visible to you."
              required
            >
              <Input {...field("name")} maxLength={120} {...register("name")} />
            </FormField>
            <FormField
              label="Instagram reel"
              htmlFor="reelId"
              error={errors.reelId?.message}
              hint="Only comments on this post trigger the automation."
              required
            >
              <Select
                {...field("reelId")}
                value={values.reelId}
                onChange={(e) => chooseReel(e.target.value)}
                placeholder="Choose a reel or post"
                options={options.reels.map((r) => ({
                  value: r.id,
                  label: `${reelLabel(r)}${r.published_at ? ` · ${formatDate(r.published_at)}` : ""}`,
                }))}
              />
            </FormField>
            {options.reels.length === 0 ? (
              <Alert tone="warning" title="No posts to choose from">
                <Link href={routes.admin.reels} className="underline">
                  Sync your reels
                </Link>{" "}
                first.
              </Alert>
            ) : null}
            <FormField
              label="Product"
              htmlFor="productId"
              error={errors.productId?.message}
              required
            >
              <Select
                {...field("productId")}
                value={values.productId}
                onChange={(e) => chooseProduct(e.target.value)}
                placeholder="Choose a product"
                options={options.products.map((p) => ({
                  value: p.id,
                  label: `${p.name} (${p.product_code})`,
                }))}
              />
            </FormField>
            <FormField
              label="Affiliate link"
              htmlFor="affiliateLinkId"
              error={errors.affiliateLinkId?.message}
              hint="It must be approved for Instagram DM before the automation can be active."
              required
            >
              <Select
                {...field("affiliateLinkId")}
                value={values.affiliateLinkId}
                onChange={(e) =>
                  setValue("affiliateLinkId", e.target.value, {
                    shouldDirty: true,
                    shouldValidate: true,
                  })
                }
                disabled={submitting || !product}
                placeholder={
                  !product
                    ? "Choose a product first"
                    : links.length === 0
                      ? "This product has no links"
                      : "Choose a link"
                }
                options={links.map((l) => ({
                  value: l.id,
                  label: `${labelFor(RETAILER_LABELS, l.retailer)} · ${l.affiliate_url.slice(0, 60)}${
                    dmBlocker(l) ? " (not usable for DM)" : ""
                  }`,
                }))}
              />
            </FormField>
            {link && blocker ? (
              <Alert tone="warning" title={blocker}>
                <Link href={routes.admin.affiliateLinkEdit(link.id)} className="underline">
                  Edit the link
                </Link>{" "}
                after checking the affiliate program&apos;s terms.
              </Alert>
            ) : null}
          </PageSection>

          <PageSection title="Trigger" contentClassName="flex flex-col gap-4">
            <FormField
              label="Keywords"
              htmlFor="keywords"
              error={errors.keywords?.message}
              hint="Separate them with commas. Capitals, extra spaces and punctuation don't matter."
              required
            >
              <Input
                {...field("keywords")}
                autoComplete="off"
                placeholder="LINK, PRICE, BUY"
                {...register("keywords")}
              />
            </FormField>
            <KeywordChips keywords={keywords} />
            <FormField
              label="Keyword matching"
              htmlFor="matchMode"
              error={errors.matchMode?.message}
              hint={MATCH_HINTS[values.matchMode]}
            >
              <Select
                {...field("matchMode")}
                {...register("matchMode")}
                disabled={submitting}
                options={Object.entries(MATCH_MODE_LABELS).map(([value, label]) => ({
                  value,
                  label,
                }))}
              />
            </FormField>
          </PageSection>

          <PageSection
            title="Replies"
            description="Meta allows one private reply per comment, within 7 days."
            contentClassName="flex flex-col gap-4"
          >
            <Switch
              label="Reply to the comment publicly"
              description="Everyone can see it. It can't contain a link."
              checked={values.publicReplyEnabled}
              disabled={submitting}
              onCheckedChange={(on) => setValue("publicReplyEnabled", on, { shouldDirty: true })}
            />
            {values.publicReplyEnabled ? (
              <FormField
                label="Public reply"
                htmlFor="publicReplyTemplate"
                error={errors.publicReplyTemplate?.message}
                required
              >
                {templateInput("publicReplyTemplate", 2)}
              </FormField>
            ) : null}
            <FormField
              label="Private reply"
              htmlFor="privateReplyTemplate"
              error={errors.privateReplyTemplate?.message}
              hint="Sent as a direct message. Variables are filled in when it's sent."
              required
            >
              {templateInput("privateReplyTemplate", 7)}
            </FormField>
          </PageSection>
        </div>

        <div className="flex flex-col gap-6 lg:sticky lg:top-20">
          <PageSection title="Live preview">
            <MessagePreview
              publicReply={publicReply}
              privateReply={values.privateReplyTemplate}
              product={product}
              link={link}
            />
          </PageSection>
          <PageSection title="Status" contentClassName="flex flex-col gap-4">
            <Switch
              label="Active"
              description="You can save it inactive and finish it later."
              checked={values.isActive}
              disabled={submitting}
              onCheckedChange={(on) => setValue("isActive", on, { shouldDirty: true })}
            />
            <AutomationChecks check={check} />
          </PageSection>
        </div>
      </div>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Link
          href={automationId ? routes.admin.automation(automationId) : routes.admin.automations}
          className={buttonVariants({ variant: "secondary" })}
        >
          Cancel
        </Link>
        <Button type="submit" loading={submitting}>
          {automationId ? "Save changes" : "Create automation"}
        </Button>
      </div>
    </form>
  );
}
