import { ExternalLink } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { PageContainer, PageSection } from "@/components/layout/page-container";
import {
  AutomationDefaultsForm,
  BrandSettingsForm,
  CatalogDefaultsForm,
  GlobalAutomationSection,
  RetentionSettingsForm,
  WhatsappSettingsForm,
} from "@/components/settings/admin-settings-sections";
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
import { getAdminSettings, getRetentionPreview } from "@/services/settings.service";

export const metadata: Metadata = { title: "Settings" };
export const instant = false;

export default async function SettingsPage() {
  await requireAdmin();
  const [settings, retentionPreview, publicPage] = await Promise.all([
    getAdminSettings(),
    getRetentionPreview(),
    getPublicPageSettings(),
  ]);

  const blockedReason =
    publicPage.programs.length === 0
      ? "First publish a product with an affiliate link that is approved for the public product page."
      : publicPage.contactEmail === ""
        ? "First add a contact email below."
        : undefined;

  return (
    <PageContainer
      title="Settings"
      description="Branding, catalog and automation defaults, public page switches, WhatsApp channel, and data retention."
      width="narrow"
    >
      <PageSection
        title="Brand identity"
        description="Name, logo and tagline shown on public pages."
      >
        <BrandSettingsForm settings={settings} />
      </PageSection>

      <PageSection
        title="Catalog defaults"
        description="Default currency for new products and manual price check reminder interval."
      >
        <CatalogDefaultsForm settings={settings} />
      </PageSection>

      <PageSection
        title="Global automation switch"
        description="Master control for Instagram comment-to-DM replies."
      >
        <GlobalAutomationSection enabled={settings.automationsEnabled} />
      </PageSection>

      <PageSection
        title="Automation defaults"
        description="Pre-filled trigger keywords, DM template and disclosure for new automations."
      >
        <AutomationDefaultsForm settings={settings} />
      </PageSection>

      <PageSection
        title="WhatsApp manual sharing"
        description="Optional WhatsApp Channel link. DealKhoj only supports manual copy-and-share via WhatsApp's official share link."
      >
        <WhatsappSettingsForm settings={settings} />
      </PageSection>

      <PageSection
        title="Public product page"
        description="Optional. Shows your published products at /shop."
        contentClassName="flex flex-col gap-6"
        actions={
          publicPage.enabled ? (
            <a
              href={routes.shop}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({ variant: "secondary", size: "sm" })}
            >
              Open page
              <ExternalLink className="size-4" aria-hidden />
            </a>
          ) : undefined
        }
      >
        <PublicPageSwitch
          enabled={publicPage.enabled}
          programs={publicPage.programs}
          blockedReason={blockedReason}
        />
        <ClickCountingSwitch
          enabled={publicPage.clicksEnabled}
          pageEnabled={publicPage.enabled}
          programs={publicPage.programs}
        />
        <p className="text-sm text-muted">
          {publicPage.publishedProducts} published{" "}
          {publicPage.publishedProducts === 1 ? "product" : "products"}.
        </p>
        {publicPage.productsWithoutLink > 0 ? (
          <Alert tone="info" title={`${publicPage.productsWithoutLink} without a shopping button`}>
            These products have no link approved for the public product page.{" "}
            <Link href={routes.admin.affiliateLinks} className="font-medium underline">
              Review affiliate links
            </Link>
          </Alert>
        ) : null}
        <ContactEmailForm contactEmail={publicPage.contactEmail} />
      </PageSection>

      <PageSection
        title="Data retention & cleanup"
        description="Automatically and manually purge expired event logs while keeping anonymized counts."
      >
        <RetentionSettingsForm settings={settings} preview={retentionPreview} />
      </PageSection>
    </PageContainer>
  );
}
