"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, type ReactNode } from "react";
import { useForm, useWatch, type Resolver } from "react-hook-form";
import { toast } from "sonner";

import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { FormField, fieldMessageId } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { routes } from "@/lib/constants/routes";
import { uploadProductImage } from "@/lib/product-images/upload-flow";
import { createProductAction, updateProductAction } from "@/lib/products/actions";
import { EMPTY_PRODUCT_FORM, type ProductFormState } from "@/lib/products/form-state";
import { todayIst } from "@/lib/products/price-verification";
import { callAction } from "@/lib/utils/call-action";
import { formatCurrency } from "@/lib/utils/format";
import { discountPercent } from "@/lib/utils/pricing";
import { slugify } from "@/lib/utils/slug";
import {
  PRICE_REVERIFY_MESSAGE,
  PRODUCT_CURRENCY,
  pricesChanged,
  productFormSchema,
  type ProductFormValues,
} from "@/lib/validations/products";

import { UploadProgress, useWarnBeforeUnload } from "./product-image-manager";
import {
  ProductImagePicker,
  pickedProblem,
  pickedUpload,
  type PickedImage,
} from "./product-image-picker";
import { visibilitySummary } from "./product-status";

type Mode =
  { kind: "create" } | { kind: "edit"; productId: string; productCode: string; archived: boolean };

const FIELDS = Object.keys(EMPTY_PRODUCT_FORM) as (keyof ProductFormState)[];

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-xl border bg-surface shadow-xs">
      <div className="border-b px-5 py-4">
        <h2 className="text-base font-semibold">{title}</h2>
        {description ? <p className="mt-0.5 text-sm text-muted">{description}</p> : null}
      </div>
      <div className="flex flex-col gap-4 p-5">{children}</div>
    </section>
  );
}

export function ProductForm({
  mode,
  defaultValues,
  categories,
  maxImageBytes,
  imageSection,
}: {
  mode: Mode;
  defaultValues: ProductFormState;
  categories: string[];
  maxImageBytes: number;
  /** Edit mode: the image manager for the existing product. */
  imageSection?: ReactNode;
}) {
  const router = useRouter();
  const categoryListId = useId();
  const [uploadController, setUploadController] = useState<AbortController | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [slugTouched, setSlugTouched] = useState(mode.kind === "edit");
  const [picked, setPicked] = useState<PickedImage | null>(null);
  const [upload, setUpload] = useState<{
    phase: "uploading" | "verifying";
    progress: number;
  } | null>(null);

  const {
    register,
    handleSubmit,
    setValue,
    setError,
    setFocus,
    control,
    formState: { errors, isDirty },
  } = useForm<ProductFormState, unknown, ProductFormValues>({
    resolver: zodResolver(productFormSchema) as unknown as Resolver<
      ProductFormState,
      unknown,
      ProductFormValues
    >,
    defaultValues,
    mode: "onTouched",
  });

  const [displayPrice, originalPrice, isActive, isPublished, isFeatured] = useWatch({
    control,
    name: ["displayPrice", "originalPrice", "isActive", "isPublished", "isFeatured"],
  });

  useWarnBeforeUnload((isDirty || picked !== null) && !submitting);

  const archived = mode.kind === "edit" && mode.archived;
  const today = todayIst();
  const priceNumber = displayPrice === "" ? null : Number(displayPrice);
  const mrpNumber = originalPrice === "" ? null : Number(originalPrice);
  const discount = discountPercent(priceNumber, mrpNumber);

  const fieldProps = (name: keyof ProductFormState) => ({
    id: name,
    "aria-invalid": errors[name] ? true : undefined,
    "aria-describedby": fieldMessageId(name),
    disabled: submitting,
  });

  function showFieldErrors(fieldErrors: Record<string, string[] | undefined> = {}) {
    let first: keyof ProductFormState | null = null;
    for (const [field, messages] of Object.entries(fieldErrors)) {
      const message = messages?.[0];
      if (message && FIELDS.includes(field as keyof ProductFormState)) {
        setError(field as keyof ProductFormState, { message });
        first ??= field as keyof ProductFormState;
      }
    }
    if (first) setFocus(first);
  }

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);

    // An edited price needs a fresh check date (the server enforces this too).
    if (
      mode.kind === "edit" &&
      values.displayPrice !== undefined &&
      pricesChanged(
        {
          displayPrice:
            defaultValues.displayPrice === "" ? null : Number(defaultValues.displayPrice),
          originalPrice:
            defaultValues.originalPrice === "" ? null : Number(defaultValues.originalPrice),
        },
        values,
      ) &&
      values.priceVerifiedOn === defaultValues.priceVerifiedOn &&
      values.priceVerifiedOn !== today
    ) {
      setError("priceVerifiedOn", { message: PRICE_REVERIFY_MESSAGE });
      setFocus("priceVerifiedOn");
      return;
    }

    if (picked) {
      const problem = pickedProblem(picked, maxImageBytes);
      if (problem) {
        setFormError(`Image: ${problem}`);
        return;
      }
    }

    setSubmitting(true);
    const result = await callAction(() =>
      mode.kind === "create"
        ? createProductAction(values)
        : updateProductAction(mode.productId, values),
    );
    if (!result.ok) {
      setSubmitting(false);
      setFormError(result.error);
      showFieldErrors(result.fieldErrors);
      return;
    }

    const productId = result.data.id;
    const image = picked ? pickedUpload(picked) : null;
    if (picked && image) {
      setUpload({ phase: "uploading", progress: 0 });
      const controller = new AbortController();
      setUploadController(controller);
      const uploaded = await uploadProductImage({
        productId,
        image,
        rightsConfirmed: picked.rightsConfirmed,
        onProgress: (progress) => setUpload({ phase: "uploading", progress }),
        onVerifying: () => setUpload({ phase: "verifying", progress: 1 }),
        signal: controller.signal,
      });
      setUploadController(null);
      if (!uploaded.ok) {
        toast.warning(`${result.message ?? "Product saved."} The image wasn't: ${uploaded.error}`, {
          duration: 8000,
        });
        router.push(routes.admin.productEdit(productId));
        return;
      }
    }

    toast.success(result.message ?? "Product saved.");
    router.push(routes.admin.product(productId));
    router.refresh();
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6" aria-busy={submitting}>
      {formError ? <Alert tone="danger" title={formError} /> : null}

      <Section title="Basics">
        <FormField label="Product name" htmlFor="name" error={errors.name?.message} required>
          <Input
            {...fieldProps("name")}
            autoFocus={mode.kind === "create"}
            maxLength={200}
            {...register("name", {
              onChange: (event) => {
                if (!slugTouched) {
                  setValue("slug", slugify(event.target.value, 120), { shouldValidate: false });
                }
              },
            })}
          />
        </FormField>

        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label="Product code"
            htmlFor="productCode"
            hint={
              mode.kind === "create"
                ? "Assigned automatically when you save (DK-0001, DK-0002, …). It never changes."
                : "Assigned automatically. It never changes."
            }
          >
            <Input
              id="productCode"
              value={mode.kind === "edit" ? mode.productCode : "DK-····"}
              readOnly
              disabled
              className="font-mono"
              aria-describedby={fieldMessageId("productCode")}
            />
          </FormField>

          <FormField
            label="Slug"
            htmlFor="slug"
            error={errors.slug?.message}
            hint="Used in the product's public URL. Lowercase letters, numbers and hyphens."
            required
          >
            <Input
              {...fieldProps("slug")}
              maxLength={120}
              autoCapitalize="none"
              spellCheck={false}
              {...register("slug", { onChange: () => setSlugTouched(true) })}
            />
          </FormField>
        </div>

        <FormField
          label="Description"
          htmlFor="description"
          error={errors.description?.message}
          hint="Optional. Up to 5000 characters."
        >
          <Textarea
            {...fieldProps("description")}
            rows={5}
            maxLength={5000}
            {...register("description")}
          />
        </FormField>

        <FormField
          label="Category"
          htmlFor="category"
          error={errors.category?.message}
          hint="Pick an existing category or type a new one."
        >
          <Input
            {...fieldProps("category")}
            list={categoryListId}
            maxLength={80}
            autoComplete="off"
            {...register("category")}
          />
          <datalist id={categoryListId}>
            {categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </FormField>
      </Section>

      <Section
        title="Product image"
        description="Shown on the public page while the product is live."
      >
        {imageSection ?? (
          <>
            <ProductImagePicker
              value={picked}
              onChange={setPicked}
              maxBytes={maxImageBytes}
              disabled={submitting}
            />
            {upload ? <UploadProgress phase={upload.phase} progress={upload.progress} /> : null}
            {upload?.phase === "uploading" ? (
              <div>
                <Button variant="secondary" size="sm" onClick={() => uploadController?.abort()}>
                  Skip image (product is already saved)
                </Button>
              </div>
            ) : null}
          </>
        )}
      </Section>

      <Section
        title="Pricing"
        description="Enter the price you see on the retailer's site. Prices are not updated automatically: visitors see when you last checked it."
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <FormField
            label="Display price (₹)"
            htmlFor="displayPrice"
            error={errors.displayPrice?.message}
            hint="The deal price shown to visitors."
          >
            <Input
              {...fieldProps("displayPrice")}
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              {...register("displayPrice")}
            />
          </FormField>
          <FormField
            label="Original price / MRP (₹)"
            htmlFor="originalPrice"
            error={errors.originalPrice?.message}
            hint="Optional. Used to show a discount."
          >
            <Input
              {...fieldProps("originalPrice")}
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              {...register("originalPrice")}
            />
          </FormField>
          <FormField label="Currency" htmlFor="currency" hint="All prices are in Indian rupees.">
            <Input
              id="currency"
              value={`${PRODUCT_CURRENCY} (₹)`}
              readOnly
              disabled
              aria-describedby={fieldMessageId("currency")}
            />
          </FormField>
        </div>

        <p className="text-sm" aria-live="polite">
          {discount !== null && priceNumber !== null && mrpNumber !== null ? (
            <span className="text-success">
              Visitors will see {formatCurrency(priceNumber)}, down from {formatCurrency(mrpNumber)}{" "}
              ({discount}% off).
            </span>
          ) : (
            <span className="text-muted">
              No discount will be shown. A discount needs both prices, with the price above zero and
              below the original price.
            </span>
          )}
        </p>

        <FormField
          label="Price last checked on"
          htmlFor="priceVerifiedOn"
          error={errors.priceVerifiedOn?.message}
          hint="The day you confirmed this price on the retailer's site. Required when a price is set."
          required={displayPrice !== ""}
          className="sm:max-w-xs"
        >
          <div className="flex gap-2">
            <Input
              {...fieldProps("priceVerifiedOn")}
              type="date"
              max={today}
              {...register("priceVerifiedOn")}
            />
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() =>
                setValue("priceVerifiedOn", today, { shouldDirty: true, shouldValidate: true })
              }
            >
              Today
            </Button>
          </div>
        </FormField>
      </Section>

      <Section
        title="Status and visibility"
        description={visibilitySummary({
          is_active: isActive,
          is_published: isPublished,
          archived_at: archived ? "archived" : null,
        })}
      >
        <Switch
          checked={isActive}
          onCheckedChange={(v) => setValue("isActive", v, { shouldDirty: true })}
          disabled={submitting}
          label="Active"
          description="Inactive products stay in the admin but are never shown publicly."
        />
        <Switch
          checked={isPublished && !archived}
          onCheckedChange={(v) => setValue("isPublished", v, { shouldDirty: true })}
          disabled={submitting || archived}
          label="Publish to the public page"
          description={
            archived
              ? "Archived products can't be published. Restore it first."
              : "Shown in the shop and on the link-in-bio page while the product is active."
          }
        />
        <Switch
          checked={isFeatured}
          onCheckedChange={(v) => setValue("isFeatured", v, { shouldDirty: true })}
          disabled={submitting}
          label="Featured"
          description="Featured products are listed first on the public page."
        />
      </Section>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Link
          href={mode.kind === "edit" ? routes.admin.product(mode.productId) : routes.admin.products}
          className={buttonVariants({ variant: "secondary" })}
          aria-disabled={submitting || undefined}
        >
          Cancel
        </Link>
        <Button type="submit" loading={submitting}>
          {mode.kind === "create" ? "Create product" : "Save changes"}
        </Button>
      </div>
    </form>
  );
}
