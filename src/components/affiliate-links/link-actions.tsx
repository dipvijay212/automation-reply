"use client";

import { Check, Copy, ExternalLink, Pencil, Power } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useCopyToClipboard } from "@/hooks/use-copy-to-clipboard";
import { setAffiliateLinkActiveAction } from "@/lib/affiliate-links/actions";
import { linkUrlProblem } from "@/lib/affiliate-links/link-checks";
import { PROMOTION_CHANNEL_LABELS, RETAILER_LABELS, labelFor } from "@/lib/constants/domain";
import { routes } from "@/lib/constants/routes";
import { callAction } from "@/lib/utils/call-action";
import type { AffiliateLinkItem } from "@/services/affiliate-links.service";

/** Copy, open, edit and activate/deactivate one link. */
export function LinkActions({ link }: { link: AffiliateLinkItem }) {
  const router = useRouter();
  const { copied, copy } = useCopyToClipboard();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const name = `${labelFor(RETAILER_LABELS, link.retailer)} link for ${link.product_name}`;
  // Older rows may hold http links: never turn anything but https into an href.
  const openable = linkUrlProblem(link.affiliate_url) === null;
  const usable = link.is_active && link.verification_status !== "broken";

  async function copyLink() {
    const approved = link.allowed_channels
      .map((channel) => labelFor(PROMOTION_CHANNEL_LABELS, channel))
      .join(", ");
    const ready = usable && approved !== "";
    const done = await copy(
      link.affiliate_url,
      ready ? `Copied. Approved only for: ${approved}.` : "Copied.",
    );
    if (done && !ready) {
      toast.warning(
        usable
          ? "No channel is approved for this link. Don't share it yet."
          : "This link is inactive or not working. Don't share it.",
      );
    }
  }

  function setActive(active: boolean) {
    startTransition(async () => {
      const result = await callAction(() => setAffiliateLinkActiveAction(link.id, active));
      setConfirming(false);
      if (!result.ok) return void toast.error(result.error);
      toast.success(result.message);
      router.refresh();
    });
  }

  return (
    <span className="inline-flex items-center gap-1">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`Copy ${name}`}
        title="Copy affiliate link"
        onClick={() => void copyLink()}
      >
        {copied ? (
          <Check className="size-4" aria-hidden />
        ) : (
          <Copy className="size-4" aria-hidden />
        )}
      </Button>
      {openable ? (
        <a
          href={link.affiliate_url}
          target="_blank"
          rel="noopener noreferrer nofollow sponsored"
          aria-label={`Open ${name} in a new tab`}
          title="Open affiliate link"
          className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
        >
          <ExternalLink className="size-4" aria-hidden />
        </a>
      ) : null}
      <Link
        href={routes.admin.affiliateLinkEdit(link.id)}
        aria-label={`Edit ${name}`}
        title="Edit"
        className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
      >
        <Pencil className="size-4" aria-hidden />
      </Link>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`${link.is_active ? "Deactivate" : "Activate"} ${name}`}
        title={link.is_active ? "Deactivate" : "Activate"}
        loading={pending}
        onClick={() =>
          link.is_active && link.active_automations > 0
            ? setConfirming(true)
            : setActive(!link.is_active)
        }
      >
        {pending ? null : <Power className="size-4" aria-hidden />}
      </Button>
      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => setActive(false)}
        loading={pending}
        tone="danger"
        title="Deactivate this link?"
        description={`${link.active_automations} active automation${
          link.active_automations === 1 ? " uses" : "s use"
        } it. Their replies won't be sent while the link is inactive.`}
        confirmLabel="Deactivate"
      />
    </span>
  );
}
