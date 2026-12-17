import type { Metadata } from "next";

import { LegalPage } from "@/components/layout/legal-page";

export const metadata: Metadata = { title: "Data Deletion" };

// Meta requires apps to provide data deletion instructions or a callback URL.
export default function DataDeletionPage() {
  return (
    <LegalPage title="Data Deletion Instructions">
      <p>
        This page will explain how to request deletion of any data DealKhoj holds about you from
        Instagram interactions. Instructions will be added before the Meta app goes live.
      </p>
    </LegalPage>
  );
}
