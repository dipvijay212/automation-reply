"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm, useWatch, type Resolver } from "react-hook-form";
import { toast } from "sonner";

import { PageSection } from "@/components/layout/page-container";
import { useWarnBeforeUnload } from "@/components/products/product-image-manager";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField, fieldMessageId } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  createAffiliateLinkAction,
  updateAffiliateLinkAction,
} from "@/lib/affiliate-links/actions";
import type { AffiliateLinkFormState } from "@/lib/affiliate-links/form-state";
import { NETWORK_RETAILER, priceWarning, trackingWarning } from "@/lib/affiliate-links/link-checks";
import {
  AFFILIATE_NETWORKS,
  AFFILIATE_NETWORK_LABELS,
  LINK_VERIFICATION_LABELS,
  PROMOTION_CHANNELS,
  PROMOTION_CHANNEL_LABELS,
  RETAILERS,
  RETAILER_LABELS,
  labelFor,
} from "@/lib/constants/domain";
import { routes } from "@/lib/constants/routes";
import { todayIst } from "@/lib/products/price-verification";
import { callAction } from "@/lib/utils/call-action";
import {
  affiliateLinkFormSchema,
  type AffiliateLinkFormValues,
} from "@/lib/validations/affiliate-links";
import type { ProductOption } from "@/services/affiliate-links.service";

type Channel = (typeof PROMOTION_CHANNELS)[number];
type Mode = { kind: "create" } | { kind: "edit"; linkId: string; activeAutomations: number };

const options = (values: readonly string[], labels: Record<string, string>, current: string) =>
  [...new Set([...values, ...(current ? [current] : [])])].map((value) => ({
    value,
    label: labelFor(labels, value),
  }));

export function AffiliateLinkForm({
  mode,
  defaultValues,
  products,
}: {
  mode: Mode;
  defaultValues: AffiliateLinkFormState;
  products: ProductOption[];
}) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [asking, setAsking] = useState<Channel | null>(null);
  const [channelsCleared, setChannelsCleared] = useState(false);

  const {
    register,
    handleSubmit,
    setValue,
    setError,
    control,
    formState: { errors, isDirty },
  } = useForm<AffiliateLinkFormState, unknown, AffiliateLinkFormValues>({
    resolver: zodResolver(affiliateLinkFormSchema) as unknown as Resolver<
      AffiliateLinkFormState,
      unknown,
      AffiliateLinkFormValues
    >,
    defaultValues,
    mode: "onTouched",
  });
  const values = useWatch({ control }) as AffiliateLinkFormState;
  useWarnBeforeUnload(isDirty && !submitting);

  const today = todayIst();
  const product = products.find((p) => p.id === values.productId);
  const networkLabel = labelFor(AFFILIATE_NETWORK_LABELS, values.affiliateNetwork);
  const retailerLabel = labelFor(RETAILER_LABELS, values.retailer);
  const hasProgram = values.retailer !== "" && values.affiliateNetwork !== "";
  const tracking = trackingWarning({
    original_url: values.originalUrl.trim(),
    affiliate_url: values.affiliateUrl.trim(),
    affiliate_network: values.affiliateNetwork,
  });
  const price = product ? priceWarning(product) : null;
  const dmRemoved =
    mode.kind === "edit" &&
    mode.activeAutomations > 0 &&
    (!values.isActive ||
      !values.channels.includes("instagram_dm") ||
      values.verificationStatus === "broken");

  const field = (name: keyof AffiliateLinkFormState) => ({
    id: name,
    "aria-invalid": errors[name] ? true : undefined,
    "aria-describedby": fieldMessageId(name),
    disabled: submitting,
  });

  function setChannels(channels: Channel[], confirmed: Channel[]) {
    setValue("channels", channels, { shouldDirty: true });
    setValue("confirmedChannels", confirmed, { shouldDirty: true });
  }

  function toggleChannel(channel: Channel, on: boolean) {
    setChannelsCleared(false);
    if (on) {
      setAsking(channel);
      return;
    }
    setChannels(
      values.channels.filter((c) => c !== channel),
      values.confirmedChannels.filter((c) => c !== channel),
    );
  }

  /** Confirmations belong to one program, so a new program starts with none. */
  function programChanged() {
    if (values.channels.length > 0) setChannelsCleared(true);
    setChannels([], []);
  }

  const onSubmit = handleSubmit(async (parsed) => {
    setFormError(null);
    setSubmitting(true);
    const result = await callAction(() =>
      mode.kind === "create"
        ? createAffiliateLinkAction(parsed)
        : updateAffiliateLinkAction(mode.linkId, parsed),
    );
    if (!result.ok) {
      setSubmitting(false);
      setFormError(result.error);
      for (const [name, messages] of Object.entries(result.fieldErrors ?? {})) {
        if (messages?.[0] && name in defaultValues) {
          setError(name as keyof AffiliateLinkFormState, { message: messages[0] });
        }
      }
      return;
    }
    toast.success(result.message);
    router.push(routes.admin.product(result.data.productId));
    router.refresh();
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6" aria-busy={submitting}>
      {formError ? <Alert tone="danger" title={formError} /> : null}

      <PageSection
        title="Link"
        description="Generate the link yourself on the affiliate platform, then paste it here. DealKhoj doesn't create affiliate links or read retailer pages."
        contentClassName="flex flex-col gap-4"
      >
        <FormField
          label="Product"
          htmlFor="productId"
          error={errors.productId?.message}
          hint={
            mode.kind === "edit"
              ? "A link stays with its product. Add a new link for another one."
              : "A product can have several links, one or more per retailer."
          }
          required
        >
          <Select
            {...field("productId")}
            disabled={submitting || mode.kind === "edit"}
            value={values.productId}
            onChange={(e) =>
              setValue("productId", e.target.value, { shouldDirty: true, shouldValidate: true })
            }
            placeholder="Choose a product"
            options={products.map((p) => ({
              value: p.id,
              label: `${p.name} (${p.product_code})`,
            }))}
          />
        </FormField>
        {price ? (
          <Alert tone="warning" title={price}>
            Check the price on the retailer&apos;s site and update the product before promoting it.
          </Alert>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Retailer" htmlFor="retailer" error={errors.retailer?.message} required>
            <Select
              {...field("retailer")}
              {...register("retailer", {
                onChange: (event) => {
                  const only = NETWORK_RETAILER[values.affiliateNetwork];
                  if (only && only !== event.target.value) setValue("affiliateNetwork", "");
                  programChanged();
                },
              })}
              disabled={submitting}
              placeholder="Choose a retailer"
              options={options(RETAILERS, RETAILER_LABELS, defaultValues.retailer)}
            />
          </FormField>
          <FormField
            label="Affiliate network"
            htmlFor="affiliateNetwork"
            error={errors.affiliateNetwork?.message}
            required
          >
            <Select
              {...field("affiliateNetwork")}
              {...register("affiliateNetwork", { onChange: programChanged })}
              disabled={submitting}
              placeholder="Choose a network"
              options={options(
                AFFILIATE_NETWORKS,
                AFFILIATE_NETWORK_LABELS,
                defaultValues.affiliateNetwork,
              ).map((o) => ({
                ...o,
                disabled: Boolean(
                  values.retailer &&
                  NETWORK_RETAILER[o.value] &&
                  NETWORK_RETAILER[o.value] !== values.retailer,
                ),
              }))}
            />
          </FormField>
        </div>

        <FormField
          label="Original product URL"
          htmlFor="originalUrl"
          error={errors.originalUrl?.message}
          hint="The product's page on the retailer's site."
          required
        >
          <Input
            {...field("originalUrl")}
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://"
            {...register("originalUrl")}
          />
        </FormField>
        <FormField
          label="Generated affiliate URL"
          htmlFor="affiliateUrl"
          error={errors.affiliateUrl?.message}
          hint="Saved exactly as pasted. Tracking parameters are never changed."
          required
        >
          <Input
            {...field("affiliateUrl")}
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://"
            {...register("affiliateUrl")}
          />
        </FormField>
        {tracking ? (
          <Alert tone="warning" title={tracking}>
            Check that you copied the link from the affiliate platform.
          </Alert>
        ) : null}

        <FormField
          label="Commission (%)"
          htmlFor="commissionRate"
          error={errors.commissionRate?.message}
          hint="Leave empty if you don't know it."
          className="sm:max-w-xs"
        >
          <Input
            {...field("commissionRate")}
            type="number"
            inputMode="decimal"
            min={0}
            max={100}
            step="0.01"
            {...register("commissionRate")}
          />
        </FormField>
        {values.commissionRate === "" ? (
          <Alert tone="warning" title="Commission rate unknown">
            You can save the link, but you won&apos;t know what a sale earns. Look the rate up on
            the affiliate platform.
          </Alert>
        ) : null}
      </PageSection>

      <PageSection
        title="Promotion channels"
        description="Every channel is off until you confirm that the affiliate program permits it. The link is never sent on a channel that's off."
        contentClassName="flex flex-col gap-4"
      >
        {channelsCleared ? (
          <Alert tone="info" title="Channels were switched off">
            The retailer or network changed, and another program has other terms. Confirm each
            channel again.
          </Alert>
        ) : null}
        {!hasProgram ? (
          <p className="text-sm text-muted">Choose a retailer and network first.</p>
        ) : null}
        {PROMOTION_CHANNELS.map((channel) => (
          <Switch
            key={channel}
            size="sm"
            label={PROMOTION_CHANNEL_LABELS[channel]}
            checked={values.channels.includes(channel)}
            disabled={submitting || !hasProgram}
            onCheckedChange={(on) => toggleChannel(channel, on)}
          />
        ))}
        {errors.channels?.message ? (
          <p role="alert" className="text-xs text-danger">
            {errors.channels.message}
          </p>
        ) : null}
        {dmRemoved ? (
          <Alert tone="warning" title="Active automations use this link">
            {mode.activeAutomations} active automation
            {mode.activeAutomations === 1 ? " sends" : "s send"} it by Instagram DM. With these
            settings their replies won&apos;t be sent.
          </Alert>
        ) : null}
      </PageSection>

      <PageSection
        title="Status and verification"
        description="Open the link yourself and check that it reaches the right product."
        contentClassName="flex flex-col gap-4"
      >
        <Switch
          label="Active"
          description="Inactive links aren't used on any channel."
          checked={values.isActive}
          disabled={submitting}
          onCheckedChange={(on) => setValue("isActive", on, { shouldDirty: true })}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label="Verification status"
            htmlFor="verificationStatus"
            error={errors.verificationStatus?.message}
            hint="Links marked as not working are never used."
          >
            <Select
              {...field("verificationStatus")}
              {...register("verificationStatus")}
              disabled={submitting}
              options={Object.entries(LINK_VERIFICATION_LABELS).map(([value, label]) => ({
                value,
                label,
              }))}
            />
          </FormField>
          {values.verificationStatus !== "unverified" ? (
            <FormField
              label="Last verified on"
              htmlFor="lastVerifiedOn"
              error={errors.lastVerifiedOn?.message}
              hint="The day you opened and checked the link."
              required
            >
              <div className="flex gap-2">
                <Input
                  {...field("lastVerifiedOn")}
                  type="date"
                  max={today}
                  {...register("lastVerifiedOn")}
                />
                <Button
                  variant="secondary"
                  disabled={submitting}
                  onClick={() =>
                    setValue("lastVerifiedOn", today, { shouldDirty: true, shouldValidate: true })
                  }
                >
                  Today
                </Button>
              </div>
            </FormField>
          ) : null}
        </div>
        <FormField
          label="Notes"
          htmlFor="notes"
          error={errors.notes?.message}
          hint="Only visible to you."
        >
          <Textarea {...field("notes")} rows={3} maxLength={2000} {...register("notes")} />
        </FormField>
      </PageSection>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Link
          href={routes.admin.affiliateLinks}
          className={buttonVariants({ variant: "secondary" })}
          aria-disabled={submitting || undefined}
        >
          Cancel
        </Link>
        <Button type="submit" loading={submitting}>
          {mode.kind === "create" ? "Add link" : "Save changes"}
        </Button>
      </div>

      <ConfirmDialog
        open={asking !== null}
        onClose={() => setAsking(null)}
        onConfirm={() => {
          if (asking) {
            setChannels([...values.channels, asking], [...values.confirmedChannels, asking]);
          }
          setAsking(null);
        }}
        title={asking ? `Does the program permit ${PROMOTION_CHANNEL_LABELS[asking]}?` : ""}
        description={`Check the current terms of ${networkLabel} for ${retailerLabel} links. DealKhoj can't check them for you, and breaking them can cost you commissions or your account. Your confirmation is recorded with the date when you save.`}
        confirmLabel="Yes, I checked the terms"
      />
    </form>
  );
}
