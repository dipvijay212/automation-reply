import type { MetadataRoute } from "next";

import { routes } from "@/lib/constants/routes";
import { getSiteUrl } from "@/lib/env/client";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: [routes.admin.root, "/api/"] },
    sitemap: `${getSiteUrl()}/sitemap.xml`,
  };
}
