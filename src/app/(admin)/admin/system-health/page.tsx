import type { Metadata } from "next";

import { HealthStatusList } from "@/components/dashboard/health-status-list";
import { PageContainer } from "@/components/layout/page-container";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireAdmin } from "@/lib/auth/dal";
import { getSystemHealth } from "@/services/system-health.service";

export const metadata: Metadata = { title: "System Health" };

export default async function SystemHealthPage() {
  await requireAdmin();
  const checks = await getSystemHealth();
  const problems = checks.filter((check) => check.state === "error").length;

  return (
    <PageContainer
      title="System Health"
      description="Configuration and connectivity of the services DealKhoj depends on."
      width="narrow"
    >
      <Card>
        <CardHeader>
          <CardTitle>Checks</CardTitle>
          <CardDescription>
            {problems === 0
              ? "No blocking problems found. Optional integrations may still be unset."
              : `${problems} blocking problem${problems === 1 ? "" : "s"} found.`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <HealthStatusList checks={checks} />
        </CardContent>
      </Card>
    </PageContainer>
  );
}
