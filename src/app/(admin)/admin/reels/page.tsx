import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { InstagramNotConnected } from "@/components/instagram/instagram-not-connected";
import { MediaListToolbar } from "@/components/instagram/media-list-toolbar";
import { MediaResults } from "@/components/instagram/media-results";
import { MediaSyncPanel } from "@/components/instagram/media-sync-panel";
import { PageContainer } from "@/components/layout/page-container";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { TableSkeleton } from "@/components/ui/skeleton";
import { requireAdmin } from "@/lib/auth/dal";
import { routes } from "@/lib/constants/routes";
import { CONNECTION_STATES } from "@/lib/instagram/connection-state";
import { hasMediaFilters, mediaListHref, syncState } from "@/lib/instagram/media";
import { mediaListParamsSchema, type MediaListParams } from "@/lib/validations/instagram-media";
import { listProductOptions, type ProductOption } from "@/services/affiliate-links.service";
import { getAutomationScope, getMediaSync, searchMedia } from "@/services/instagram-media.service";
import { getInstagramConnection } from "@/services/instagram.service";

export const metadata: Metadata = { title: "Reels" };
export const instant = false;

export default async function ReelsPage({ searchParams }: PageProps<"/admin/reels">) {
  await requireAdmin();
  const params = mediaListParamsSchema.parse(await searchParams);
  const { state, usable, account } = await getInstagramConnection();
  const [sync, products, automations] = await Promise.all([
    account ? getMediaSync(account.id) : null,
    listProductOptions(),
    getAutomationScope(),
  ]);
  const status = CONNECTION_STATES[state];

  return (
    <PageContainer
      title="Reels"
      description="Reels and posts from your account, and the products they feature."
      actions={<Badge tone={status.tone}>Instagram · {status.label}</Badge>}
    >
      {account ? (
        <>
          <MediaSyncPanel sync={sync} state={syncState(sync)} canSync={usable} />
          {usable ? null : (
            <Alert tone="warning" title={status.hint}>
              Saved posts stay here. <Link href={routes.admin.instagram}>Open Instagram</Link> to
              reconnect.
            </Alert>
          )}
        </>
      ) : (
        <InstagramNotConnected feature="Syncing posts" />
      )}
      {automations.switchedOn ? null : (
        <Alert tone="info" title="Automated replies are switched off">
          An automation shown as enabled doesn&apos;t send anything yet.
        </Alert>
      )}
      {automations.forAllPosts > 0 ? (
        <Alert tone="info" title="Some automations cover every post">
          {automations.forAllPosts} enabled without a specific post. The Automation column counts
          only automations set up for that post.
        </Alert>
      ) : null}
      <MediaListToolbar params={params} products={products} />
      <Suspense key={mediaListHref(params)} fallback={<TableSkeleton rows={8} columns={6} />}>
        <Results accountId={account?.id ?? null} params={params} products={products} />
      </Suspense>
    </PageContainer>
  );
}

async function Results({
  accountId,
  params,
  products,
}: {
  accountId: string | null;
  params: MediaListParams;
  products: ProductOption[];
}) {
  const list = await searchMedia(accountId, params);
  // Without an account, the "not connected" message already says what to do.
  if (!accountId && list.total === 0 && !hasMediaFilters(params)) return null;
  return <MediaResults list={list} params={params} products={products} />;
}
