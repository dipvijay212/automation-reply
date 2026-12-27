import { Download, Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { PageContainer } from "@/components/layout/page-container";
import { ProductListToolbar } from "@/components/products/product-list-toolbar";
import { ProductResults } from "@/components/products/product-results";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton, TableSkeleton } from "@/components/ui/skeleton";
import { requireAdmin } from "@/lib/auth/dal";
import { routes } from "@/lib/constants/routes";
import { productListHref } from "@/lib/products/list-params";
import { productListParamsSchema, type ProductListParams } from "@/lib/validations/products";
import { listProductCategories, searchProducts } from "@/services/products.service";

export const metadata: Metadata = { title: "Products" };
export const instant = false;

export default async function ProductsPage({ searchParams }: PageProps<"/admin/products">) {
  await requireAdmin();
  const params = productListParamsSchema.parse(await searchParams);
  const categories = await listProductCategories();

  return (
    <PageContainer
      title="Products"
      description="Affiliate products and deals. Prices are entered manually and show when they were last checked."
      actions={
        <>
          <a
            href={routes.api.exportProducts}
            download
            className={buttonVariants({ variant: "secondary" })}
          >
            <Download className="size-4" aria-hidden />
            Export CSV
          </a>
          <Link href={routes.admin.productNew} className={buttonVariants()}>
            <Plus className="size-4" aria-hidden />
            Add product
          </Link>
        </>
      }
    >
      <ProductListToolbar params={params} categories={categories} />
      {/* Keyed by the query so every filter change shows a loading state. */}
      <Suspense key={productListHref(params)} fallback={<ResultsSkeleton view={params.view} />}>
        <Results params={params} />
      </Suspense>
    </PageContainer>
  );
}

async function Results({ params }: { params: ProductListParams }) {
  const list = await searchProducts(params);
  return <ProductResults list={list} params={params} />;
}

function ResultsSkeleton({ view }: { view: ProductListParams["view"] }) {
  if (view === "table") {
    return (
      <div className="rounded-xl border bg-surface p-4" aria-busy aria-label="Loading products">
        <TableSkeleton rows={8} columns={6} />
      </div>
    );
  }
  return (
    <ul
      className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
      aria-busy
      aria-label="Loading products"
    >
      {Array.from({ length: 8 }, (_, i) => (
        <li key={i} className="flex flex-col gap-3 rounded-xl border bg-surface p-4">
          <Skeleton className="aspect-square w-full" />
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-3 w-1/3" />
          <Skeleton className="h-5 w-1/2" />
        </li>
      ))}
    </ul>
  );
}
