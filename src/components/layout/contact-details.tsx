import { Suspense } from "react";

import { instagramProfileUrl, siteConfig } from "@/lib/constants/site";
import { getPublicPageOrDefault } from "@/services/catalog.service";

/** Email (set by the admin under Settings) and Instagram. */
export function ContactDetails() {
  return (
    <>
      <Suspense>
        <ContactEmail />
      </Suspense>
      <a
        href={instagramProfileUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="underline hover:text-foreground"
      >
        Instagram: @{siteConfig.instagramHandle}
      </a>
    </>
  );
}

async function ContactEmail() {
  const { contactEmail } = await getPublicPageOrDefault();
  if (!contactEmail) return null;
  return (
    <>
      <a href={`mailto:${contactEmail}`} className="underline hover:text-foreground">
        {contactEmail}
      </a>
      {" · "}
    </>
  );
}
