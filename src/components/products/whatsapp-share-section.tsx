"use client";

import { Check, Copy, ExternalLink, MessageCircle } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useCopyToClipboard } from "@/hooks/use-copy-to-clipboard";
import { RETAILER_LABELS, labelFor } from "@/lib/constants/domain";
import { routes } from "@/lib/constants/routes";
import {
  buildWhatsappShareText,
  buildWhatsappShareUrl,
  filterWhatsappApprovedLinks,
  type WhatsappShareLink,
  type WhatsappShareProduct,
} from "@/lib/whatsapp/share";

export function WhatsappShareSection({
  product,
  productId,
  links,
  disclosure,
  channelUrl,
}: {
  product: WhatsappShareProduct;
  productId: string;
  links: WhatsappShareLink[];
  disclosure: string;
  channelUrl: string;
}) {
  const approvedLinks = useMemo(() => filterWhatsappApprovedLinks(links), [links]);
  const [selectedLinkId, setSelectedLinkId] = useState(approvedLinks[0]?.id ?? "");
  const activeLink = approvedLinks.find((l) => l.id === selectedLinkId) ?? approvedLinks[0];
  const generatedText = useMemo(
    () => (activeLink ? buildWhatsappShareText({ product, link: activeLink, disclosure }) : ""),
    [activeLink, disclosure, product],
  );
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? generatedText;
  const { copied, copy } = useCopyToClipboard();

  if (approvedLinks.length === 0) {
    return (
      <Alert tone="info" title="No link approved for WhatsApp">
        To share this product manually on WhatsApp, confirm WhatsApp channel permissions on an
        active affiliate link first.{" "}
        <Link href={`${routes.admin.affiliateLinks}?product=${productId}`} className="underline">
          Manage affiliate links
        </Link>
        .
      </Alert>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {approvedLinks.length > 1 ? (
        <FormField label="Approved affiliate link" htmlFor="wa-share-link">
          <Select
            id="wa-share-link"
            value={activeLink?.id ?? ""}
            onChange={(e) => {
              setSelectedLinkId(e.target.value);
              setDraft(null);
            }}
            options={approvedLinks.map((l) => ({
              value: l.id,
              label: `${labelFor(RETAILER_LABELS, l.retailer)} · ${l.affiliate_url.slice(0, 60)}`,
            }))}
          />
        </FormField>
      ) : null}

      <FormField
        label="Promotional message"
        htmlFor="wa-share-message"
        hint="Includes the approved affiliate link and disclosure. Edit if needed before copying or opening WhatsApp."
      >
        <Textarea
          id="wa-share-message"
          rows={5}
          value={text}
          onChange={(e) => setDraft(e.target.value)}
        />
      </FormField>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={!text.trim()}
          onClick={() => void copy(text)}
        >
          {copied ? <Check className="size-4 text-success" aria-hidden /> : <Copy className="size-4" aria-hidden />}
          {copied ? "Copied" : "Copy message"}
        </Button>

        <a
          href={buildWhatsappShareUrl(text)}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonVariants({ variant: "primary", size: "sm" })}
        >
          <MessageCircle className="size-4" aria-hidden />
          Open WhatsApp
        </a>

        {channelUrl && channelUrl.startsWith("https://") ? (
          <a
            href={channelUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonVariants({ variant: "secondary", size: "sm" })}
          >
            Open WhatsApp Channel
            <ExternalLink className="size-4" aria-hidden />
          </a>
        ) : null}

        {draft !== null ? (
          <Button variant="ghost" size="sm" onClick={() => setDraft(null)}>
            Reset text
          </Button>
        ) : null}
      </div>
    </div>
  );
}

