import { AtSign } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { buttonVariants } from "@/components/ui/button";
import { routes } from "@/lib/constants/routes";
import { instagramProfileUrl } from "@/lib/constants/site";
import { cn } from "@/lib/utils/cn";
import { getBrandConfigOrDefault, getPublicPageOrDefault } from "@/services/catalog.service";

import { Logo } from "./logo";

async function BrandLogo() {
  const brand = await getBrandConfigOrDefault();
  return <Logo brandName={brand.brandName} logoUrl={brand.brandLogoUrl} />;
}

export function PublicHeader({ className }: { className?: string }) {
  return (
    <header className={cn("flex items-center justify-between py-4", className)}>
      <Suspense fallback={<Logo />}>
        <BrandLogo />
      </Suspense>
      <div className="flex items-center gap-1">
        <Suspense>
          <ShopLink />
        </Suspense>
        <a
          href={instagramProfileUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonVariants({ variant: "secondary", size: "sm" })}
        >
          <AtSign className="size-4" aria-hidden />
          Follow
        </a>
      </div>
    </header>
  );
}

/** Only while the public product page is switched on. */
async function ShopLink() {
  const { enabled } = await getPublicPageOrDefault();
  if (!enabled) return null;
  return (
    <Link href={routes.shop} className={buttonVariants({ variant: "ghost", size: "sm" })}>
      Shop
    </Link>
  );
}
