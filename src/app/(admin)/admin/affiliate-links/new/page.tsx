import type { Metadata } from "next";
import Link from "next/link";

import { AffiliateLinkForm } from "@/components/affiliate-links/link-form";
import { PageContainer } from "@/components/layout/page-container";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { emptyLinkForm } from "@/lib/affiliate-links/form-state";
import { requireAdmin } from "@/lib/auth/dal";
import { routes } from "@/lib/constants/routes";
import { listProductOptions } from "@/services/affiliate-links.service";

export const metadata: Metadata = { title: "Add affiliate link" };
export const instant = false;

export default async function NewAffiliateLinkPage({
  searchParams,
}: PageProps<"/admin/affiliate-links/new">) {
  await requireAdmin();
  const [{ product }, products] = await Promise.all([searchParams, listProductOptions()]);
  const preselected = products.find((p) => p.id === product)?.id;

  return (
    <PageContainer title="Add affiliate link" width="narrow">
      {products.length === 0 ? (
        <EmptyState
          title="Add a product first"
          description="Every affiliate link belongs to a product."
          action={
            <Link href={routes.admin.productNew} className={buttonVariants()}>
              Add product
            </Link>
          }
          className="rounded-xl border bg-surface"
        />
      ) : (
        <AffiliateLinkForm
          mode={{ kind: "create" }}
          defaultValues={emptyLinkForm(preselected)}
          products={products}
        />
      )}
    </PageContainer>
  );
}
