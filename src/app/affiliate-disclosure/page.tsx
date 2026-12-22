import type { Metadata } from "next";
import Link from "next/link";

import { ContactDetails } from "@/components/layout/contact-details";
import { LegalPage } from "@/components/layout/legal-page";
import { routes } from "@/lib/constants/routes";
import { siteConfig } from "@/lib/constants/site";

export const metadata: Metadata = {
  title: "Affiliate Disclosure",
  description: `How ${siteConfig.name} earns affiliate commissions, how prices and availability work, and how purchases are completed on retailer websites.`,
  alternates: { canonical: routes.affiliateDisclosure },
};

export default function AffiliateDisclosurePage() {
  return (
    <LegalPage title="Affiliate Disclosure">
      <p>Last updated: 22 December 2026</p>

      <h2>1. How {siteConfig.name} earns commissions</h2>
      <p>
        {siteConfig.name} participates in affiliate marketing programs, including Amazon Associates,
        Flipkart Affiliate, EarnKaro, and similar partner networks. When you click an outbound
        shopping link on our website (such as on the{" "}
        <Link href={routes.shop} className="text-brand underline underline-offset-4">
          shop page
        </Link>
        ) or in one of our posts, reels, or messages and make a qualifying purchase, we may earn a
        commission from the retailer—at <strong>no extra cost to you</strong>.
      </p>
      <p>As an Amazon Associate I earn from qualifying purchases.</p>

      <h2>2. Prices and availability may change</h2>
      <p>
        Prices, MRP figures, discounts, and stock status displayed on {siteConfig.name} are checked
        manually as of the date shown. Retailer prices, offers, and availability can change at any
        time without notice. Please always check the latest price and availability directly on the
        retailer&apos;s site before completing a purchase.
      </p>

      <h2>3. You purchase directly from the retailer</h2>
      <p>
        {siteConfig.name} is a product discovery and deal-sharing platform. We do not sell products
        directly, process payments, hold inventory, or ship orders. Every purchase takes place
        directly on the third-party retailer&apos;s website, and order fulfillment, warranties,
        delivery, customer support, and returns are governed by that retailer&apos;s terms and
        policies.
      </p>

      <h2>4. More information</h2>
      <p>
        For details on how we handle information and site policies, see our{" "}
        <Link href={routes.privacy} className="text-brand underline underline-offset-4">
          Privacy Policy
        </Link>{" "}
        and{" "}
        <Link href={routes.terms} className="text-brand underline underline-offset-4">
          Terms of Use
        </Link>
        .
      </p>

      <h2>5. Contact</h2>
      <p>
        If you have questions about our affiliate relationships, contact {siteConfig.name}:{" "}
        <ContactDetails />
      </p>
    </LegalPage>
  );
}
