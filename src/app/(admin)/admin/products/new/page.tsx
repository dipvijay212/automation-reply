import type { Metadata } from "next";

import { PageContainer } from "@/components/layout/page-container";
import { ProductForm } from "@/components/products/product-form";
import { requireAdmin } from "@/lib/auth/dal";
import { getProductImageMaxBytes } from "@/lib/product-images/config";
import { EMPTY_PRODUCT_FORM } from "@/lib/products/form-state";
import { listProductCategories } from "@/services/products.service";

export const metadata: Metadata = { title: "Add product" };
export const instant = false;

export default async function NewProductPage() {
  await requireAdmin();
  const categories = await listProductCategories();

  return (
    <PageContainer
      title="Add product"
      description="New products are active but not published until you switch on publishing."
      width="narrow"
    >
      <ProductForm
        mode={{ kind: "create" }}
        defaultValues={EMPTY_PRODUCT_FORM}
        categories={categories}
        maxImageBytes={getProductImageMaxBytes()}
      />
    </PageContainer>
  );
}
