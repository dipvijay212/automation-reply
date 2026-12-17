import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { ProductImage } from "@/components/products/product-image";
import { AffiliateDisclosure } from "@/components/shop/affiliate-disclosure";
import { ClickCounter } from "@/components/shop/click-counter";
import { ShopButtons } from "@/components/shop/shop-buttons";
import { VerifiedPrice } from "@/components/shop/verified-price";
import { Badge } from "@/components/ui/badge";
import { LoadingRegion, Skeleton } from "@/components/ui/skeleton";
import { routes } from "@/lib/constants/routes";
import { siteConfig } from "@/lib/constants/site";
import { productImageUrl } from "@/lib/product-images/config";
import { parseProductCode, shopHref } from "@/lib/validations/shop";
import { getPublicPage, getPublishedProduct } from "@/services/catalog.service";

type Props = PageProps<"/shop/[productCode]">;

/** Null for unknown and unpublished products, and while the page is off. */
async function loadProduct(params: Props["params"]) {
  const code = parseProductCode((await params).productCode);
  return code ? getPublishedProduct(code) : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const product = await loadProduct(params);
  if (!product) return { title: "Page not found", robots: { index: false } };

  const title = `${product.name} (${product.product_code})`;
  const text = product.description?.replace(/\s+/g, " ").trim();
  const description = text
    ? text.length > 155
      ? `${text.slice(0, 154).trimEnd()}…`
      : text
    : `${product.name}, product code ${product.product_code}, on ${siteConfig.name}.`;
  const url = routes.shopProduct(product.product_code);
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      title,
      description,
      url,
      siteName: siteConfig.name,
      locale: siteConfig.locale,
      images: product.image_path
        ? [{ url: productImageUrl(product.image_path), alt: product.name }]
        : undefined,
    },
  };
}

export default function ShopProductPage({ params }: Props) {
  return (
    <div className="flex flex-col gap-6 py-4 sm:py-8">
      <Suspense fallback={<ProductSkeleton />}>
        <Product params={params} />
      </Suspense>
    </div>
  );
}

async function Product({ params }: Pick<Props, "params">) {
  const product = await loadProduct(params);
  if (!product) notFound();
  // After `params`: earlier it would run at build time, without a database.
  const { countsClicks } = await getPublicPage();

  return (
    <>
      <Link
        href={routes.shop}
        className="inline-flex items-center gap-1.5 self-start rounded-md py-1 text-sm font-medium text-brand hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden />
        All products
      </Link>
      <article className="grid gap-6 md:grid-cols-2 md:gap-8">
        <div className="relative aspect-square overflow-hidden rounded-xl border bg-white">
          <ProductImage
            product={product}
            eager
            sizes="(min-width: 1024px) 480px, (min-width: 768px) 50vw, 100vw"
            className="p-3"
          />
        </div>
        <div className="flex flex-col gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {product.category ? (
                <Link
                  href={shopHref({ category: product.category })}
                  className="rounded-md text-sm text-muted hover:underline"
                >
                  <span className="inline-block first-letter:uppercase">{product.category}</span>
                </Link>
              ) : null}
              {product.is_featured ? <Badge tone="accent">Featured</Badge> : null}
            </div>
            <h1 className="text-2xl font-semibold tracking-tight">{product.name}</h1>
            <p className="text-sm text-muted">
              Product code: <span className="font-mono">{product.product_code}</span>
            </p>
          </div>
          <VerifiedPrice product={product} />
          <AffiliateDisclosure products={[product]} />
          <ShopButtons product={product} size="lg" />
          {product.description ? (
            <div className="space-y-1 border-t pt-4">
              <h2 className="text-base font-semibold">About this product</h2>
              <p className="text-sm leading-6 whitespace-pre-line text-muted">
                {product.description}
              </p>
            </div>
          ) : null}
        </div>
      </article>
      {countsClicks && product.links.length > 0 ? (
        <ClickCounter productCode={product.product_code} />
      ) : null}
    </>
  );
}

function ProductSkeleton() {
  return (
    <LoadingRegion label="Loading product" className="grid gap-6 md:grid-cols-2 md:gap-8">
      <Skeleton className="aspect-square rounded-xl" />
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-3/4" />
        <Skeleton className="h-5 w-1/3" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-11 w-full" />
      </div>
    </LoadingRegion>
  );
}
