import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { ContactDetails } from "@/components/layout/contact-details";
import { LegalPage } from "@/components/layout/legal-page";
import { routes } from "@/lib/constants/routes";
import { siteConfig } from "@/lib/constants/site";
import { getPublicPageOrDefault } from "@/services/catalog.service";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: `What data ${siteConfig.name} processes, why, how long it is kept, and how to have it deleted.`,
  alternates: { canonical: routes.privacy },
};

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy">
      <p>Last updated: 21 December 2026</p>

      <h2>1. Visiting this website</h2>
      <p>
        {siteConfig.name} does not offer public user registration, set visitor tracking cookies, or
        run third-party advertising trackers. When you visit the website, our hosting and database
        providers process standard technical request metadata (such as IP address and user agent)
        to serve pages securely over HTTPS and protect against abuse.
      </p>
      <Suspense>
        <ClickCounting />
      </Suspense>

      <h2>2. Affiliate shopping links</h2>
      <p>
        Shopping buttons link directly to third-party merchants or affiliate networks with{" "}
        <code>rel=&quot;sponsored nofollow noopener&quot;</code>. When you follow a shopping link,
        the merchant and affiliate network may see the referral source and use their own cookies to
        attribute commissions. Purchases, payments, shipping, and returns happen solely on the
        merchant&apos;s site under that merchant&apos;s privacy policy; {siteConfig.name} never
        receives payment or order details.
      </p>

      <h2>3. Instagram comments and direct messages</h2>
      <p>
        {siteConfig.name} connects its official Instagram Professional account through Meta&apos;s
        Instagram API with Instagram Login. When you comment on an eligible post/reel or message the
        connected account, Meta sends webhook event data containing your Instagram username, scoped
        Instagram user ID, comment or message text, media reference, and timestamp.
      </p>
      <ul>
        <li>
          <strong>Purpose:</strong> Matching configured trigger keywords, preventing duplicate replies
          (single reply per comment within Meta&apos;s 7-day private reply window), honoring rate
          limits, and troubleshooting failed deliveries.
        </li>
        <li>
          <strong>Automated retention:</strong> Webhook event payloads are automatically purged by
          daily database cleanup after the configured retention window (30 days by default). Message
          delivery logs and completed queue jobs are purged after the configured retention window (90
          days by default), except jobs flagged for manual delivery verification until resolved.
        </li>
        <li>
          <strong>Message unsends:</strong> When Meta notifies us that a direct message was deleted,
          stored message text is immediately erased and unsent replies are cancelled.
        </li>
        <li>
          <strong>No resale or profiling:</strong> Instagram identifiers and handles are masked in
          administrative event/log inspection views and are never sold or shared with third-party
          data brokers.
        </li>
      </ul>

      <h2>4. Infrastructure and sub-processors</h2>
      <p>
        {siteConfig.name} relies on Netlify (frontend application delivery over HTTPS), Supabase
        (PostgreSQL database, Row Level Security, private product-image storage, Vault token
        encryption, and Edge Functions), and Meta Platforms (official Instagram APIs). Only the
        authorized site administrator can sign in to the private management dashboard.
      </p>

      <h2>5. Your rights and data deletion</h2>
      <p>
        You may request access to, correction of, or immediate deletion of Instagram interaction data
        associated with your account. Follow the steps on our{" "}
        <Link href={routes.dataDeletion} className="text-brand underline underline-offset-4">
          Data Deletion Instructions
        </Link>{" "}
        page or contact us directly below.
      </p>

      <h2>6. Contact</h2>
      <p>
        {siteConfig.name}: <ContactDetails />
      </p>
    </LegalPage>
  );
}

/** Follows the admin's click-counting toggle under Settings. */
async function ClickCounting() {
  const { countsClicks } = await getPublicPageOrDefault();
  return countsClicks ? (
    <p>
      <strong>Aggregate product analytics:</strong> When enabled by the site administrator,{" "}
      {siteConfig.name} records aggregate hourly page-view and outbound click totals per product in
      an anonymous counter table. No IP addresses, cookies, browser fingerprints, or personal
      identifiers are stored, and browsers sending Do Not Track (DNT) or Global Privacy Control
      (GPC) signals are excluded automatically.
    </p>
  ) : (
    <p>
      <strong>Aggregate product analytics:</strong> Click and view counting is currently turned off;
      no link-click or view counters are recorded.
    </p>
  );
}
