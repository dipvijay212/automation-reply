import { Link2 } from "lucide-react";
import { Suspense } from "react";

import { LogoMark } from "@/components/layout/logo";
import { EmptyState } from "@/components/ui/empty-state";
import { siteConfig } from "@/lib/constants/site";
import { getBrandConfigOrDefault } from "@/services/catalog.service";

async function BrandHero() {
  const brand = await getBrandConfigOrDefault();
  return (
    <section className="flex flex-col items-center gap-3 text-center">
      <LogoMark brandName={brand.brandName} logoUrl={brand.brandLogoUrl} className="size-20 text-2xl" />
      <h1 className="text-2xl font-semibold tracking-tight">{brand.brandName}</h1>
      {brand.tagline ? <p className="max-w-md text-sm text-muted">{brand.tagline}</p> : null}
    </section>
  );
}

/**
 * Public link-in-bio page (replaces Linktree).
 */
export default function HomePage() {
  return (
    <div className="flex flex-col gap-8 py-8">
      <Suspense
        fallback={
          <section className="flex flex-col items-center gap-3 text-center">
            <div className="flex size-20 items-center justify-center rounded-full bg-brand text-2xl font-bold text-brand-foreground">
              DK
            </div>
            <h1 className="text-2xl font-semibold tracking-tight">{siteConfig.name}</h1>
            <p className="max-w-md text-sm text-muted">{siteConfig.tagline}</p>
          </section>
        }
      >
        <BrandHero />
      </Suspense>

      <EmptyState
        icon={Link2}
        title="Deals are on the way"
        description="Product links from our Instagram posts and reels will appear here."
      />
    </div>
  );
}
