import type { Metadata } from "next";
import { Suspense } from "react";

import { RefreshButton } from "@/components/instagram/workflow-buttons";
import { PageContainer } from "@/components/layout/page-container";
import { MessageFilter, MessageResults } from "@/components/messages/message-results";
import { Alert } from "@/components/ui/alert";
import { TableSkeleton } from "@/components/ui/skeleton";
import { requireAdmin } from "@/lib/auth/dal";
import {
  messageListHref,
  messageListParamsSchema,
  type MessageListParams,
} from "@/lib/validations/messages";
import {
  countUncertain,
  listMessageProductOptions,
  listMessages,
} from "@/services/messages.service";

export const metadata: Metadata = { title: "Messages" };
export const instant = false;

export default async function MessagesPage({ searchParams }: PageProps<"/admin/messages">) {
  await requireAdmin();
  const params = messageListParamsSchema.parse(await searchParams);
  const [uncertain, products] = await Promise.all([countUncertain(), listMessageProductOptions()]);
  return (
    <PageContainer
      title="Messages"
      description="Replies to comments and what happened to them. Accepted means Meta returned a message ID, not that it was read."
      actions={<RefreshButton label="Refresh" />}
    >
      {uncertain > 0 ? (
        <Alert
          tone="warning"
          title={
            uncertain === 1
              ? "1 message needs your review"
              : `${uncertain} messages need your review`
          }
        >
          They may or may not have been sent, so they aren&apos;t retried automatically or blindly.
          Choose Review on the messages marked Uncertain.
        </Alert>
      ) : null}
      <MessageFilter params={params} products={products} />
      <Suspense key={messageListHref(params)} fallback={<TableSkeleton rows={8} columns={5} />}>
        <Results params={params} />
      </Suspense>
    </PageContainer>
  );
}

async function Results({ params }: { params: MessageListParams }) {
  return <MessageResults list={await listMessages(params)} params={params} />;
}
