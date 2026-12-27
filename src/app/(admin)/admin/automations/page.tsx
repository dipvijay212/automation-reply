import { Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AutomationResults } from "@/components/automations/automation-results";
import { AutomationToolbar } from "@/components/automations/automation-toolbar";
import { SendingNotice } from "@/components/automations/sending-notice";
import { PageContainer } from "@/components/layout/page-container";
import { buttonVariants } from "@/components/ui/button";
import { TableSkeleton } from "@/components/ui/skeleton";
import { requireAdmin } from "@/lib/auth/dal";
import { automationListHref, reelLabel } from "@/lib/automations/form-state";
import { routes } from "@/lib/constants/routes";
import {
  automationListParamsSchema,
  type AutomationListParams,
} from "@/lib/validations/automations";
import { getAutomationReel, listAutomations } from "@/services/automations.service";

export const metadata: Metadata = { title: "Automations" };
export const instant = false;

export default async function AutomationsPage({ searchParams }: PageProps<"/admin/automations">) {
  await requireAdmin();
  const params = automationListParamsSchema.parse(await searchParams);
  const reel = params.reel ? await getAutomationReel(params.reel) : null;
  return (
    <PageContainer
      title="Automations"
      description="When someone comments a keyword on a reel, reply with the product's link by DM."
      actions={
        <Link
          href={reel ? routes.admin.automationNewForReel(reel.id) : routes.admin.automationNew}
          className={buttonVariants()}
        >
          <Plus className="size-4" aria-hidden />
          Create automation
        </Link>
      }
    >
      <SendingNotice />
      <AutomationToolbar
        params={params}
        reelName={params.reel ? (reel ? reelLabel(reel) : "Unknown post") : null}
      />
      <Suspense key={automationListHref(params)} fallback={<TableSkeleton rows={6} columns={6} />}>
        <Results params={params} />
      </Suspense>
    </PageContainer>
  );
}

async function Results({ params }: { params: AutomationListParams }) {
  return <AutomationResults list={await listAutomations(params)} params={params} />;
}
