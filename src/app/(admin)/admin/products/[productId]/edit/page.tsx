import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { PageContainer } from "@/components/layout/page-container";
import { ProductForm } from "@/components/products/product-form";
import { ProductImageManager } from "@/components/products/product-image-manager";
import { Alert } from "@/components/ui/alert";
import { requireAdmin } from "@/lib/auth/dal";
import { getProductImageMaxBytes } from "@/lib/product-images/config";
import { productToFormState } from "@/lib/products/form-state";
import { getProductDetail, listProductCategories } from "@/services/products.service";

export const metadata: Metadata = { title: "Edit product" };
export const instant = false;

export default async function EditProductPage({
  params,
}: PageProps<"/admin/products/[productId]/edit">) {
  await requireAdmin();
  const { productId } = await params;
  const [detail, categories] = await Promise.all([
    getProductDetail(productId),
    listProductCategories(),
  ]);
  if (!detail) notFound();
  const { product, image } = detail;

  return (
    <PageContainer
      title={`Edit ${product.name}`}
      description={<span className="font-mono">{product.product_code}</span>}
      width="narrow"
    >
      {product.archived_at ? (
        <Alert tone="info" title="This product is archived">
          You can edit it, but it can&apos;t be published until you restore it.
        </Alert>
      ) : null}
      <ProductForm
        // Remount with fresh values after a save elsewhere.
        key={product.updated_at}
        mode={{
          kind: "edit",
          productId: product.id,
          productCode: product.product_code,
          archived: product.archived_at !== null,
        }}
        defaultValues={productToFormState(product)}
        categories={categories}
        maxImageBytes={getProductImageMaxBytes()}
        imageSection={
          <>
            {!image && product.image_url ? (
              <Alert tone="info">
                This product uses an external image URL. Uploading an image here replaces it on the
                public page.
              </Alert>
            ) : null}
            <ProductImageManager
              productId={product.id}
              productName={product.name}
              isPublic={product.is_public}
              initialImage={image}
              maxBytes={getProductImageMaxBytes()}
            />
          </>
        }
      />
    </PageContainer>
  );
}
