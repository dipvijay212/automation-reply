import type { MetadataRoute } from "next";
import { connection } from "next/server";

import { routes } from "@/lib/constants/routes";
import { getSiteUrl } from "@/lib/env/client";
import { getPublicPage, getPublishedProducts } from "@/services/catalog.service";

/** A sitemap may list 50,000 URLs. */
const MAX_PAGES = 490;

/** Product pages are listed only while the public page is on. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  const site = getSiteUrl();
  const entries: MetadataRoute.Sitemap = [
    routes.home,
    routes.affiliateDisclosure,
    routes.privacy,
    routes.terms,
  ].map((path) => ({
    url: `${site}${path}`,
  }));
  if (!(await getPublicPage()).enabled) return entries;

  entries.push({ url: `${site}${routes.shop}` });
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const list = await getPublishedProducts({ page, limit: 100 });
    for (const product of list.products) {
      entries.push({
        url: `${site}${routes.shopProduct(product.product_code)}`,
        lastModified: product.updated_at,
      });
    }
    if (page >= list.pageCount) break;
  }
  return entries;
}
