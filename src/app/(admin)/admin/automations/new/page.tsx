import type { Metadata } from "next";

import { AutomationForm } from "@/components/automations/automation-form";
import { PageContainer } from "@/components/layout/page-container";
import { requireAdmin } from "@/lib/auth/dal";
import { newAutomation } from "@/lib/automations/form-state";
import { automationListParamsSchema } from "@/lib/validations/automations";
import { getAutomationOptions } from "@/services/automations.service";
import { getAdminSettings } from "@/services/settings.service";

export const metadata: Metadata = { title: "Create automation" };
export const instant = false;

export default async function NewAutomationPage({
  searchParams,
}: PageProps<"/admin/automations/new">) {
  await requireAdmin();
  const { reel: reelId } = automationListParamsSchema.parse(await searchParams);
  const [options, settings] = await Promise.all([getAutomationOptions(), getAdminSettings()]);
  const reel = options.reels.find((r) => r.id === reelId);
  // Only offer the reel's product when it can still be chosen.
  const product = options.products.find((p) => p.id === reel?.product_id);
  return (
    <PageContainer title="Create automation" description="Comment keyword to direct message.">
      <AutomationForm
        automationId={null}
        defaultValues={newAutomation(
          reel && { id: reel.id, product_id: product?.id ?? null },
          {
            keywords: settings.defaultKeywords,
            privateReplyTemplate: settings.defaultPrivateReplyTemplate,
          },
        )}
        options={options}
      />
    </PageContainer>
  );
}
