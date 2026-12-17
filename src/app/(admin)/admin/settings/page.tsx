import { ExternalLink } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { PageContainer, PageSection } from "@/components/layout/page-container";
import {
  ClickCountingSwitch,
  ContactEmailForm,
  PublicPageSwitch,
} from "@/components/settings/public-page-settings";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { requireAdmin } from "@/lib/auth/dal";
import { routes } from "@/lib/constants/routes";
import { getPublicPageSettings } from "@/services/public-page.service";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  await requireAdmin();
  const { enabled, contactEmail, clicksEnabled, publishedProducts, productsWithoutLink, programs } =
    await getPublicPageSettings();
  const blockedReason =
    programs.length === 0
      ? "First publish a product with an affiliate link that is approved for the public product page."
      : contactEmail === ""
        ? "First add a contact email below."
        : undefined;

  return (
    <PageContainer title="Settings" width="narrow">
      <PageSection
        title="Public product page"
        description="Optional. Shows your published products at /shop."
        contentClassName="flex flex-col gap-6"
        actions={
          enabled ? (
            <a
              href={routes.shop}
              target="_blank"
              className={buttonVariants({ variant: "secondary", size: "sm" })}
            >
              Open page
              <ExternalLink className="size-4" aria-hidden />
            </a>
          ) : undefined
        }
      >
        <PublicPageSwitch enabled={enabled} programs={programs} blockedReason={blockedReason} />
        <p className="text-sm text-muted">
          {publishedProducts} published {publishedProducts === 1 ? "product" : "products"}.
        </p>
        {productsWithoutLink > 0 ? (
          <Alert tone="info" title={`${productsWithoutLink} without a shopping button`}>
            These products have no link approved for the public product page.{" "}
            <Link href={routes.admin.affiliateLinks} className="font-medium underline">
              Review affiliate links
            </Link>
          </Alert>
        ) : null}
        <ClickCountingSwitch enabled={clicksEnabled} pageEnabled={enabled} programs={programs} />
        <ContactEmailForm contactEmail={contactEmail} />
      </PageSection>
    </PageContainer>
  );
}
