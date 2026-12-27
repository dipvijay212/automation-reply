import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { AutomationForm } from "@/components/automations/automation-form";
import { PageContainer } from "@/components/layout/page-container";
import { requireAdmin } from "@/lib/auth/dal";
import { automationToFormState } from "@/lib/automations/form-state";
import { routes } from "@/lib/constants/routes";
import { getAutomation, getAutomationOptions } from "@/services/automations.service";

export const metadata: Metadata = { title: "Edit automation" };
export const instant = false;

export default async function EditAutomationPage({
  params,
}: PageProps<"/admin/automations/[automationId]/edit">) {
  await requireAdmin();
  const { automationId } = await params;
  const detail = await getAutomation(automationId);
  if (!detail) notFound();
  const { automation } = detail;
  // Archived ones are restored from the details page first.
  if (automation.archived_at) redirect(routes.admin.automation(automation.id));
  return (
    <PageContainer title="Edit automation" description={automation.name}>
      <AutomationForm
        key={automation.updated_at}
        automationId={automation.id}
        defaultValues={automationToFormState(automation)}
        options={await getAutomationOptions(automation)}
      />
    </PageContainer>
  );
}
