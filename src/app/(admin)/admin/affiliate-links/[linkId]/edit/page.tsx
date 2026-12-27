import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AffiliateLinkForm } from "@/components/affiliate-links/link-form";
import { PageContainer } from "@/components/layout/page-container";
import { linkToFormState } from "@/lib/affiliate-links/form-state";
import { requireAdmin } from "@/lib/auth/dal";
import { RETAILER_LABELS, labelFor } from "@/lib/constants/domain";
import { getAffiliateLink } from "@/services/affiliate-links.service";

export const metadata: Metadata = { title: "Edit affiliate link" };
export const instant = false;

export default async function EditAffiliateLinkPage({
  params,
}: PageProps<"/admin/affiliate-links/[linkId]/edit">) {
  await requireAdmin();
  const { linkId } = await params;
  const detail = await getAffiliateLink(linkId);
  if (!detail) notFound();
  const { link, product, activeAutomations } = detail;

  return (
    <PageContainer
      title={`Edit ${labelFor(RETAILER_LABELS, link.retailer)} link`}
      description={`${product.name} · ${product.product_code}`}
      width="narrow"
    >
      <AffiliateLinkForm
        key={link.updated_at}
        mode={{ kind: "edit", linkId: link.id, activeAutomations }}
        defaultValues={linkToFormState(link)}
        products={[product]}
      />
    </PageContainer>
  );
}
