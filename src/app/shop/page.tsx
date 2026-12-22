import { SearchX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { ClickCounter } from "@/components/shop/click-counter";
import { ProductGrid } from "@/components/shop/product-grid";
import { ShopFilters } from "@/components/shop/shop-filters";
import { ProductGridSkeleton } from "@/components/shop/shop-skeleton";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { routes } from "@/lib/constants/routes";
import { siteConfig } from "@/lib/constants/site";
import {
  SHOP_FEATURED_LIMIT,
  isFiltered,
  shopHref,
  shopParamsSchema,
  type ShopParams,
} from "@/lib/validations/shop";
import {
  getPublicPage,
  getPublishedFilters,
  getPublishedProducts,
  type PublishedProductList,
} from "@/services/catalog.service";

export async function generateMetadata({ searchParams }: PageProps<"/shop">): Promise<Metadata> {
  const params = shopParamsSchema.parse(await searchParams);
  const { enabled } = await getPublicPage();
  if (!enabled) return { title: "Page not found", robots: { index: false } };

  const title = "Shop the deals";
  const description = `Products from ${siteConfig.name}'s posts and reels, with links to Amazon and Flipkart. Search by name or product code.`;
  const url = shopHref({ page: params.page });
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, siteName: siteConfig.name, locale: siteConfig.locale },
    // Filtered lists repeat the same products: follow their links only.
    robots: isFiltered(params) ? { index: false, follow: true } : undefined,
  };
}

export default function ShopPage({ searchParams }: PageProps<"/shop">) {
  return (
    <div className="flex flex-col gap-4 py-4 sm:gap-5 sm:py-6">
      <Suspense fallback={<ProductGridSkeleton />}>
        <Shop searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Shop({ searchParams }: Pick<PageProps<"/shop">, "searchParams">) {
  const params = shopParamsSchema.parse(await searchParams);
  const [{ enabled, countsClicks }, filters] = await Promise.all([
    getPublicPage(),
    getPublishedFilters(),
  ]);
  if (!enabled) notFound();

  return (
    <>
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Shop the deals</h1>
        <p className="font-medium text-accent-strong">{siteConfig.tagline}</p>
      </div>
      <ShopFilters params={params} {...filters} />
      {/* Keyed by the query so every filter change shows a loading state. */}
      <Suspense key={shopHref(params)} fallback={<ProductGridSkeleton />}>
        <Results params={params} />
      </Suspense>
      {countsClicks ? <ClickCounter /> : null}
    </>
  );
}

async function Results({ params }: { params: ShopParams }) {
  const filtered = isFiltered(params);
  const [list, featured] = await Promise.all([
    getPublishedProducts(params),
    filtered || params.page > 1
      ? null
      : getPublishedProducts({ featuredOnly: true, limit: SHOP_FEATURED_LIMIT }),
  ]);

  if (list.total === 0) {
    return (
      <EmptyState
        icon={SearchX}
        title={filtered ? "No matching products" : "No products yet"}
        description={
          filtered
            ? "Check the product code from the reel, or remove the filters."
            : "Check back soon, or follow us on Instagram."
        }
        action={
          filtered ? (
            <Link href={routes.shop} className={buttonVariants({ variant: "secondary" })}>
              Show all products
            </Link>
          ) : undefined
        }
      />
    );
  }

  const featuredProducts = featured?.products ?? [];
  return (
    <>
      {featuredProducts.length > 0 ? (
        <section aria-labelledby="featured" className="flex flex-col gap-3">
          <h2 id="featured" className="text-lg font-semibold">
            Featured products
          </h2>
          <ProductGrid products={featuredProducts} eagerImages={2} />
        </section>
      ) : null}
      <section aria-labelledby="products" className="flex flex-col gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="products" className="text-lg font-semibold">
              {filtered
                ? `${list.total} ${list.total === 1 ? "product" : "products"} found`
                : "Latest products"}
            </h2>
            {filtered ? (
              <Link href={routes.shop} className="text-sm font-medium text-brand hover:underline">
                Clear search and filters
              </Link>
            ) : null}
          </div>
          <p className="text-xs leading-5 text-muted sm:text-sm">
            Affiliate links — we may earn a commission at no extra cost to you.{" "}
            <Link
              href={routes.affiliateDisclosure}
              className="font-medium text-brand underline underline-offset-4 hover:opacity-80"
            >
              Affiliate disclosure
            </Link>
          </p>
        </div>
        <ProductGrid products={list.products} eagerImages={featuredProducts.length > 0 ? 0 : 2} />
      </section>
      <PageLinks list={list} params={params} />
    </>
  );
}

function PageLinks({ list, params }: { list: PublishedProductList; params: ShopParams }) {
  if (list.pageCount <= 1) return null;
  const link = buttonVariants({ variant: "secondary" });
  return (
    <nav aria-label="Pages" className="flex items-center justify-center gap-4 text-sm">
      {list.page > 1 ? (
        <Link href={shopHref({ ...params, page: list.page - 1 })} rel="prev" className={link}>
          Newer
        </Link>
      ) : null}
      <span className="text-muted">
        Page {list.page} of {list.pageCount}
      </span>
      {list.page < list.pageCount ? (
        <Link href={shopHref({ ...params, page: list.page + 1 })} rel="next" className={link}>
          Older
        </Link>
      ) : null}
    </nav>
  );
}
