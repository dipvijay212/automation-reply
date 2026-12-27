import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { AutomationActions } from "@/components/automations/automation-actions";
import { AutomationChecks } from "@/components/automations/automation-checks";
import { AutomationStatusBadge } from "@/components/automations/automation-results";
import { KeywordChips } from "@/components/automations/keyword-chips";
import { MessagePreview } from "@/components/automations/message-preview";
import { SendingNotice } from "@/components/automations/sending-notice";
import { PageContainer, PageSection } from "@/components/layout/page-container";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { requireAdmin } from "@/lib/auth/dal";
import { reelLabel } from "@/lib/automations/form-state";
import { MATCH_MODE_LABELS, RETAILER_LABELS, labelFor } from "@/lib/constants/domain";
import { routes } from "@/lib/constants/routes";
import { formatDate, formatDateTime } from "@/lib/utils/format";
import { getAutomation } from "@/services/automations.service";

export const metadata: Metadata = { title: "Automation" };
export const instant = false;

function Field({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-4">
      <dt className="w-40 shrink-0 text-sm text-muted">{term}</dt>
      <dd className="min-w-0 text-sm break-words">{children}</dd>
    </div>
  );
}

export default async function AutomationDetailsPage({
  params,
}: PageProps<"/admin/automations/[automationId]">) {
  await requireAdmin();
  const { automationId } = await params;
  const detail = await getAutomation(automationId);
  if (!detail) notFound();
  const { automation, check } = detail;
  const { reel, product, link } = automation;

  return (
    <PageContainer
      title={automation.name}
      description={<AutomationStatusBadge automation={automation} />}
      actions={
        <>
          <Link href={routes.admin.automations} className={buttonVariants({ variant: "ghost" })}>
            <ArrowLeft className="size-4" aria-hidden />
            Automations
          </Link>
          <AutomationActions automation={automation} />
        </>
      }
    >
      {automation.archived_at ? (
        <Alert tone="info" title={`Archived on ${formatDate(automation.archived_at)}`}>
          Restore it to edit or use it again. It comes back paused.
        </Alert>
      ) : (
        <>
          <SendingNotice />
          <AutomationChecks check={check} />
        </>
      )}
      <div className="grid items-start gap-6 lg:grid-cols-3">
        <PageSection title="Configuration" className="lg:col-span-2">
          <dl className="flex flex-col gap-3">
            <Field term="Instagram reel">
              {!reel ? (
                "All posts"
              ) : reel.permalink && !reel.missing_since ? (
                <a
                  href={reel.permalink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline"
                >
                  {reelLabel(reel)}
                </a>
              ) : (
                reelLabel(reel)
              )}
            </Field>
            <Field term="Product">
              <Link href={routes.admin.product(product.id)} className="underline">
                {product.name}
              </Link>{" "}
              <span className="font-mono text-xs text-muted">{product.product_code}</span>
            </Field>
            <Field term="Price last checked">
              {product.price_last_verified_at
                ? formatDate(product.price_last_verified_at)
                : "Never"}
            </Field>
            <Field term="Affiliate link">
              <Link href={routes.admin.affiliateLinkEdit(link.id)} className="underline">
                {labelFor(RETAILER_LABELS, link.retailer)}
              </Link>
              <span className="block text-xs break-all text-muted">{link.affiliate_url}</span>
            </Field>
            <Field term="Keywords">
              <KeywordChips keywords={automation.trigger_keywords} />
            </Field>
            <Field term="Keyword matching">
              {labelFor(MATCH_MODE_LABELS, automation.match_mode)}
            </Field>
            <Field term="Public reply">{automation.public_reply_template ? "On" : "Off"}</Field>
            <Field term="Created">{formatDateTime(automation.created_at)}</Field>
            <Field term="Last changed">{formatDateTime(automation.updated_at)}</Field>
          </dl>
        </PageSection>
        <PageSection title="Messages">
          <MessagePreview
            publicReply={automation.public_reply_template}
            privateReply={automation.private_reply_template ?? ""}
            product={product}
            link={link}
          />
        </PageSection>
      </div>
    </PageContainer>
  );
}
