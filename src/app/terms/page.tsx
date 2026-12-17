import type { Metadata } from "next";

import { LegalPage } from "@/components/layout/legal-page";

export const metadata: Metadata = { title: "Terms of Use" };

// Template content. Review with a legal adviser before publishing.
export default function TermsPage() {
  return (
    <LegalPage title="Terms of Use">
      <p>
        This page will set out the terms for using DealKhoj, including the affiliate disclosure and
        that prices and availability are set by third-party retailers.
      </p>
    </LegalPage>
  );
}
