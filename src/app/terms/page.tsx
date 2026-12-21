import type { Metadata } from "next";
import Link from "next/link";

import { ContactDetails } from "@/components/layout/contact-details";
import { LegalPage } from "@/components/layout/legal-page";
import { routes } from "@/lib/constants/routes";
import { siteConfig } from "@/lib/constants/site";

export const metadata: Metadata = {
  title: "Terms of Use",
  description: `Terms governing the public ${siteConfig.name} catalogue, affiliate links, and automated Instagram replies.`,
  alternates: { canonical: routes.terms },
};

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Use">
      <p>Last updated: 21 December 2026</p>

      <h2>1. Acceptance and scope</h2>
      <p>
        By accessing {siteConfig.name} (including its public link-in-bio page, optional product
        catalogue at <code>/shop</code>, and keyword-triggered Instagram comment or direct-message
        replies), you agree to these Terms of Use and our{" "}
        <Link href={routes.privacy} className="text-brand underline underline-offset-4">
          Privacy Policy
        </Link>
        .
      </p>

      <h2>2. Affiliate disclosure and third-party retailers</h2>
      <p>
        {siteConfig.name} participates in commercial affiliate marketing programs (such as Amazon
        Associates, Flipkart Affiliate, EarnKaro, and similar partner networks). Outbound shopping
        links are marked as sponsored and direct you straight to the third-party merchant&apos;s
        website. We may earn a commission on qualifying purchases at no additional cost to you.
      </p>
      <p>
        {siteConfig.name} does not sell products directly, process payments, manage inventory, or
        fulfill orders. Product warranties, delivery, pricing at checkout, and returns are governed
        exclusively by the merchant&apos;s own terms and policies.
      </p>

      <h2>3. Manual pricing and availability notices</h2>
      <p>
        Product prices, MRP figures, and discounts shown on {siteConfig.name} or included in
        automated Instagram replies are entered and verified manually by the site administrator as
        of the displayed verification date. Because retailer prices and stock change frequently,
        always confirm the current price and availability on the merchant&apos;s page before buying.
      </p>

      <h2>4. Automated Instagram replies</h2>
      <p>
        When you comment with a configured keyword on an enabled Instagram reel or post, our
        official Meta integration sends an automated private reply (and optional public comment
        acknowledgment) containing the requested product details and approved affiliate link. Replies
        are sent only once per comment within Meta&apos;s 7-day eligibility window and only in
        response to your interaction.
      </p>

      <h2>5. Permitted use</h2>
      <p>
        You agree not to scrape, overload, reverse engineer, attempt unauthorized administrative
        access, forge webhook requests, or interfere with the normal operation or security controls
        of {siteConfig.name}.
      </p>

      <h2>6. Disclaimer and limitation of liability</h2>
      <p>
        The website and automated replies are provided on an &quot;as is&quot; and &quot;as
        available&quot; basis without warranties of uninterrupted availability or real-time price
        accuracy. To the fullest extent permitted by applicable law, {siteConfig.name} is not liable
        for third-party retailer actions, delivery issues, price discrepancies, or temporary hosting
        and Meta API outages.
      </p>

      <h2>7. Contact</h2>
      <p>
        Questions regarding these terms may be sent to {siteConfig.name}: <ContactDetails />
      </p>
    </LegalPage>
  );
}
