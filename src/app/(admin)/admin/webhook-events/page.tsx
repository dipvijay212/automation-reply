import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { RefreshButton } from "@/components/instagram/workflow-buttons";
import { PageContainer } from "@/components/layout/page-container";
import { Alert } from "@/components/ui/alert";
import { TableSkeleton } from "@/components/ui/skeleton";
import { EventFilters, EventResults } from "@/components/webhook-events/event-results";
import { requireAdmin } from "@/lib/auth/dal";
import { routes } from "@/lib/constants/routes";
import { formatDateTime } from "@/lib/utils/format";
import {
  webhookListHref,
  webhookListParamsSchema,
  type WebhookListParams,
} from "@/lib/validations/webhook-events";
import { getInstagramConnection } from "@/services/instagram.service";
import { listWebhookEvents } from "@/services/webhook-events.service";

export const metadata: Metadata = { title: "Webhook events" };
export const instant = false;

export default async function WebhookEventsPage({
  searchParams,
}: PageProps<"/admin/webhook-events">) {
  await requireAdmin();
  const params = webhookListParamsSchema.parse(await searchParams);
  const { account } = await getInstagramConnection();
  return (
    <PageContainer
      title="Webhook events"
      description="Comments and messages Meta delivered, and what happened to them."
      actions={<RefreshButton label="Refresh" />}
    >
      {account?.webhook_subscribed_at ? (
        <p className="text-sm text-muted">
          @{account.username} is subscribed to {account.webhook_fields.join(", ")} since{" "}
          {formatDateTime(account.webhook_subscribed_at)}.
        </p>
      ) : (
        <Alert
          tone="warning"
          title={account ? "The account isn't subscribed" : "No Instagram account is connected"}
        >
          Meta sends no events until the account itself is subscribed. Verifying the webhook in
          Meta&apos;s dashboard isn&apos;t enough.{" "}
          <Link href={routes.admin.instagram} className="underline">
            {account ? "Subscribe it" : "Connect an account"}
          </Link>
          .
        </Alert>
      )}
      <EventFilters params={params} />
      <Suspense key={webhookListHref(params)} fallback={<TableSkeleton rows={8} columns={5} />}>
        <Results params={params} />
      </Suspense>
    </PageContainer>
  );
}

async function Results({ params }: { params: WebhookListParams }) {
  return <EventResults list={await listWebhookEvents(params)} params={params} />;
}
