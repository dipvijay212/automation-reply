import { Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { LinkListToolbar } from "@/components/affiliate-links/link-list-toolbar";
import { LinkResults } from "@/components/affiliate-links/link-results";
import { PageContainer } from "@/components/layout/page-container";
import { buttonVariants } from "@/components/ui/button";
import { TableSkeleton } from "@/components/ui/skeleton";
import { linkListHref } from "@/lib/affiliate-links/list-params";
import { requireAdmin } from "@/lib/auth/dal";
import { routes } from "@/lib/constants/routes";
import { linkListParamsSchema, type LinkListParams } from "@/lib/validations/affiliate-links";
import { listProductOptions, searchAffiliateLinks } from "@/services/affiliate-links.service";

export const metadata: Metadata = { title: "Affiliate Links" };
export const instant = false;

export default async function AffiliateLinksPage({
  searchParams,
}: PageProps<"/admin/affiliate-links">) {
  await requireAdmin();
  const params = linkListParamsSchema.parse(await searchParams);
  const products = await listProductOptions();

  return (
    <PageContainer
      title="Affiliate Links"
      description="Links you generated on approved affiliate platforms, and the channels each one may be used on."
      actions={
        <Link href={routes.admin.affiliateLinkNew} className={buttonVariants()}>
          <Plus className="size-4" aria-hidden />
          Add link
        </Link>
      }
    >
      <LinkListToolbar params={params} products={products} />
      <Suspense
        key={linkListHref(params)}
        fallback={
          <div className="rounded-xl border bg-surface p-4" aria-busy aria-label="Loading links">
            <TableSkeleton rows={8} columns={6} />
          </div>
        }
      >
        <Results params={params} />
      </Suspense>
    </PageContainer>
  );
}

async function Results({ params }: { params: LinkListParams }) {
  return <LinkResults list={await searchAffiliateLinks(params)} params={params} />;
}
