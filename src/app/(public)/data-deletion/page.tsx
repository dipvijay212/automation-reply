import type { Metadata } from "next";
import Link from "next/link";

import { ContactDetails } from "@/components/layout/contact-details";
import { LegalPage } from "@/components/layout/legal-page";
import { routes } from "@/lib/constants/routes";
import { siteConfig } from "@/lib/constants/site";

export const metadata: Metadata = {
  title: "Data Deletion Instructions",
  description: `How to request deletion of Instagram interaction data processed by ${siteConfig.name}.`,
  alternates: { canonical: routes.dataDeletion },
};

export default function DataDeletionPage() {
  return (
    <LegalPage title="Data Deletion Instructions">
      <p>Last updated: 21 December 2026</p>

      <h2>1. Data covered by Instagram interactions</h2>
      <p>
        {siteConfig.name} does not create accounts for Instagram commenters or public website
        visitors. When you interact with our connected Instagram Professional account (for example,
        commenting a trigger keyword on a reel or sending a direct message), Meta delivers webhook
        events containing your Instagram username, scoped Instagram user ID, comment/message text,
        and interaction timestamp so we can deliver the requested product reply once.
      </p>
      <p>
        This data is stored exclusively in restricted administrative tables (
        <code>webhook_events</code>, <code>message_queue</code>, <code>message_logs</code>, and{" "}
        <code>instagram_test_replies</code>) accessible only to the authenticated site
        administrator and protected by PostgreSQL Row Level Security.
      </p>

      <h2>2. Automatic data deletion</h2>
      <ul>
        <li>
          <strong>Scheduled retention purge:</strong> Automated daily cleanup deletes{" "}
          <code>webhook_events</code> records after 30 days (configurable by the admin) and{" "}
          <code>message_logs</code> / completed <code>message_queue</code> records after 90 days
          (configurable by the admin). Only anonymous aggregate totals remain in{" "}
          <code>analytics_counts</code>, which contain no usernames or user IDs.
        </li>
        <li>
          <strong>Message unsends:</strong> If you delete a direct message you sent to our
          Instagram account, Meta&apos;s webhook triggers immediate erasure of the stored message text
          and cancels any pending automated replies for that event.
        </li>
      </ul>

      <h2>3. Request immediate deletion</h2>
      <p>
        To request immediate deletion of any Instagram interaction records before automatic expiry:
      </p>
      <ul>
        <li>
          Email <ContactDetails /> with the subject{" "}
          <strong>&quot;Instagram Data Deletion Request&quot;</strong>.
        </li>
        <li>
          Include your Instagram <strong>@username</strong> and, if known, the approximate date or
          reel you commented on so we can locate the exact records.
        </li>
        <li>
          The site administrator will delete matching records across <code>webhook_events</code>,{" "}
          <code>message_queue</code>, <code>message_logs</code>, and{" "}
          <code>instagram_test_replies</code> and reply once completed (typically within 7 days).
        </li>
      </ul>
      <p>
        You can also revoke app access at any time from your Instagram account under{" "}
        <strong>Settings &rarr; Website permissions / Apps and websites</strong>.
      </p>

      <h2>4. Meta App Dashboard configuration</h2>
      <p>
        {siteConfig.name} integrates via <strong>Instagram API with Instagram Login</strong> and
        provides this page URL (<code>{routes.dataDeletion}</code>) as the{" "}
        <strong>Data Deletion Instructions URL</strong> in Meta App Settings &rarr; Basic. For
        additional details on retention and privacy controls, see our{" "}
        <Link href={routes.privacy} className="text-brand underline underline-offset-4">
          Privacy Policy
        </Link>
        .
      </p>
    </LegalPage>
  );
}
