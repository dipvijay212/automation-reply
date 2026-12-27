import { ArrowLeft, MousePointerClick, Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { ProductLinksTable } from "@/components/affiliate-links/link-results";
import { PageContainer, PageSection } from "@/components/layout/page-container";
import { PriceSummary } from "@/components/products/price-summary";
import { ProductActionButtons } from "@/components/products/product-actions";
import { ProductThumbnail } from "@/components/products/product-results";
import { ProductStatusBadges, visibilitySummary } from "@/components/products/product-status";
import { WhatsappShareSection } from "@/components/products/whatsapp-share-section";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { requireAdmin } from "@/lib/auth/dal";
import { AUTOMATION_TRIGGER_LABELS } from "@/lib/constants/domain";
import { routes } from "@/lib/constants/routes";
import { formatDate, formatNumber } from "@/lib/utils/format";
import { getProductDetail } from "@/services/products.service";
import { getAdminSettings } from "@/services/settings.service";

export const metadata: Metadata = { title: "Product" };
export const instant = false;

const label = (map: Record<string, string>, key: string) => map[key] ?? key;

function Field({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-4">
      <dt className="w-40 shrink-0 text-sm text-muted">{term}</dt>
      <dd className="min-w-0 text-sm break-words">{children}</dd>
    </div>
  );
}

export default async function ProductDetailsPage({
  params,
}: PageProps<"/admin/products/[productId]">) {
  await requireAdmin();
  const { productId } = await params;
  const [detail, settings] = await Promise.all([getProductDetail(productId), getAdminSettings()]);
  if (!detail) notFound();
  const { product, image, links, automations, clickCount, priceVerificationIntervalDays } = detail;
  const enabledAutomations = automations.filter((a) => a.is_enabled).length;

  return (
    <PageContainer
      title={product.name}
      description={
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-mono">{product.product_code}</span>
          <ProductStatusBadges product={product} />
        </span>
      }
      actions={
        <>
          <Link href={routes.admin.products} className={buttonVariants({ variant: "ghost" })}>
            <ArrowLeft className="size-4" aria-hidden />
            Products
          </Link>
          <ProductActionButtons product={product} />
        </>
      }
    >
      {product.archived_at ? (
        <Alert tone="info" title={`Archived on ${formatDate(product.archived_at)}`}>
          Hidden from the public page. Restore it to make it active again; it comes back
          unpublished.
        </Alert>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6">
          <PageSection title="Image">
            <ProductThumbnail
              product={{ name: product.name, thumbnailUrl: image?.previewUrl ?? product.image_url }}
              className="aspect-square w-full"
            />
            <p className="mt-2 text-xs text-muted">
              {image
                ? `${image.width}×${image.height} · uploaded ${formatDate(image.createdAt)}`
                : product.image_url
                  ? "External image URL"
                  : "No image. Add one on the edit page."}
            </p>
          </PageSection>

          <PageSection title="Pricing">
            <PriceSummary
              price={product.display_price}
              mrp={product.original_price}
              verifiedAt={product.price_last_verified_at}
              staleAfterDays={priceVerificationIntervalDays}
            />
            <p className="mt-3 text-xs text-muted">
              Entered manually from the retailer&apos;s site, not a live price. Retailer prices
              change; check it again before promoting.
            </p>
          </PageSection>
        </div>

        <div className="flex flex-col gap-6 lg:col-span-2">
          <PageSection title="Details">
            <dl className="flex flex-col gap-3">
              <Field term="Product code">
                <span className="font-mono">{product.product_code}</span>
              </Field>
              <Field term="Slug">
                <span className="font-mono">{product.slug}</span>
              </Field>
              <Field term="Category">
                <span className="capitalize">{product.category ?? "—"}</span>
              </Field>
              <Field term="Visibility">{visibilitySummary(product)}</Field>
              <Field term="Created">
                {formatDate(product.created_at, { dateStyle: "medium", timeStyle: "short" })}
              </Field>
              <Field term="Last updated">
                {formatDate(product.updated_at, { dateStyle: "medium", timeStyle: "short" })}
              </Field>
              <Field term="Description">
                {product.description ? (
                  <span className="whitespace-pre-line">{product.description}</span>
                ) : (
                  <span className="text-muted">No description</span>
                )}
              </Field>
            </dl>
          </PageSection>

          <PageSection
            title="Affiliate links"
            description={`${links.length} link${links.length === 1 ? "" : "s"}`}
            actions={
              product.archived_at ? null : (
                <Link
                  href={`${routes.admin.affiliateLinkNew}?product=${product.id}`}
                  className={buttonVariants({ variant: "secondary", size: "sm" })}
                >
                  <Plus className="size-4" aria-hidden />
                  Add link
                </Link>
              )
            }
          >
            <ProductLinksTable links={links} />
          </PageSection>

          <PageSection
            title="WhatsApp manual sharing"
            description="Generate promotional copy with an approved affiliate link and disclosure, then copy or open WhatsApp manually."
          >
            <WhatsappShareSection
              product={product}
              productId={product.id}
              links={links}
              disclosure={settings.defaultAffiliateDisclosure}
              channelUrl={settings.whatsappChannelUrl}
            />
          </PageSection>

          <PageSection
            title="Automations"
            description={
              automations.length === 0
                ? "None"
                : `${enabledAutomations} of ${automations.length} enabled`
            }
          >
            {automations.length === 0 ? (
              <p className="text-sm text-muted">No automations use this product.</p>
            ) : (
              <ul className="divide-y">
                {automations.map((a) => (
                  <li
                    key={a.id}
                    className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
                  >
                    <span className="flex flex-col">
                      <span className="text-sm font-medium">{a.name}</span>
                      <span className="text-xs text-muted">
                        {label(AUTOMATION_TRIGGER_LABELS, a.trigger_type)}
                      </span>
                    </span>
                    <Badge tone={a.is_enabled ? "success" : "neutral"}>
                      {a.is_enabled ? "Enabled" : "Disabled"}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </PageSection>

          <PageSection title="Clicks">
            <p className="flex items-center gap-2 text-sm">
              <MousePointerClick className="size-4 text-muted" aria-hidden />
              {formatNumber(clickCount)} recorded click{clickCount === 1 ? "" : "s"}
            </p>
          </PageSection>
        </div>
      </div>
    </PageContainer>
  );
}
