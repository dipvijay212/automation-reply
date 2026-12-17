import type { Metadata } from "next";
import { Suspense } from "react";

import { ContactDetails } from "@/components/layout/contact-details";
import { LegalPage } from "@/components/layout/legal-page";
import { routes } from "@/lib/constants/routes";
import { siteConfig } from "@/lib/constants/site";
import { getPublicPageOrDefault } from "@/services/catalog.service";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: `What data ${siteConfig.name} processes, why, and how to have it deleted.`,
  alternates: { canonical: routes.privacy },
};

// Describes what the app does today. Update it together with the code, and when
// the settings webhooks.retention_days (30) or messages.retention_days (90)
// change. Have a legal adviser review it before publishing.
export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy">
      <p>Last updated: 17 December 2026</p>

      <h2>Visiting this website</h2>
      <p>
        You don&apos;t need an account. We don&apos;t set cookies for visitors or use advertising
        trackers. Our hosting providers process technical data such as your IP address and browser
        type to deliver the site and keep it secure.
      </p>
      <Suspense>
        <ClickCounting />
      </Suspense>

      <h2>Shopping links</h2>
      <p>
        The shopping buttons are affiliate links. They open the retailer&apos;s site, sometimes
        through an affiliate network. The retailer and the network can see that you came from{" "}
        {siteConfig.name} and may set cookies to credit us with a commission. Your purchase, payment
        and delivery details go to the retailer only; we don&apos;t receive them. The
        retailer&apos;s own privacy policy applies there.
      </p>

      <h2>Instagram comments and messages</h2>
      <p>
        When you comment on our posts or message our account, Instagram sends us your username, your
        Instagram ID, the text and its time. We use this only to answer you, for example with the
        product link you asked for, and to prevent duplicate replies. Received events are deleted
        after about 30 days, and the record of replies after about 90 days.
      </p>

      <h2>Who processes the data</h2>
      <p>
        We use service providers for hosting and our database (Supabase), and Meta for Instagram. We
        don&apos;t sell personal data.
      </p>

      <h2>Your choices</h2>
      <p>
        You can ask what we hold about you, or ask us to correct or delete it, using the contact
        details below. For Instagram data, include your username so that we can find it.
      </p>

      <h2>Contact</h2>
      <p>
        {siteConfig.name}: <ContactDetails />
      </p>
    </LegalPage>
  );
}

/** Follows the admin's switch under Settings. */
async function ClickCounting() {
  const { countsClicks } = await getPublicPageOrDefault();
  return countsClicks ? (
    <p>
      We count how often a product page is viewed and how often a shopping link is opened. We keep
      only totals per product and hour. They contain no IP address, browser details, location or ID,
      so they can&apos;t be linked to you. If your browser sends Do Not Track or Global Privacy
      Control, we don&apos;t count you.
    </p>
  ) : (
    <p>We don&apos;t use analytics or record which shopping links you open.</p>
  );
}
