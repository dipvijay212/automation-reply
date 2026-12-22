import Link from "next/link";
import { Suspense } from "react";

import { routes } from "@/lib/constants/routes";
import { siteConfig } from "@/lib/constants/site";
import { cn } from "@/lib/utils/cn";
import { getBrandConfigOrDefault } from "@/services/catalog.service";

import { ContactDetails } from "./contact-details";

const links = [
  { href: routes.affiliateDisclosure, label: "Affiliate disclosure" },
  { href: routes.privacy, label: "Privacy policy" },
  { href: routes.terms, label: "Terms" },
  { href: routes.dataDeletion, label: "Data deletion" },
];

async function BrandName() {
  const { brandName } = await getBrandConfigOrDefault();
  return <>{brandName}</>;
}

export function PublicFooter({ className }: { className?: string }) {
  return (
    <footer className={cn("space-y-3 py-8 text-center text-xs text-muted", className)}>
      <p>
        <Suspense fallback={siteConfig.name}>
          <BrandName />
        </Suspense>{" "}
        may earn a commission from qualifying purchases made through links on this site, at no extra
        cost to you.
      </p>
      <p>
        Contact: <ContactDetails />
      </p>
      <nav aria-label="Legal" className="flex flex-wrap justify-center gap-x-4 gap-y-1">
        {links.map((link) => (
          <Link key={link.href} href={link.href} className="py-1 hover:text-foreground">
            {link.label}
          </Link>
        ))}
      </nav>
    </footer>
  );
}
