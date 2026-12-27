import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { PageContainer } from "@/components/layout/page-container";
import { ReelEditorForm } from "@/components/studio/reel-editor-form";
import { buttonVariants } from "@/components/ui/button";
import { requireAdmin } from "@/lib/auth/dal";
import { CONTENT_PUBLISH_PERMISSION } from "@/lib/constants/domain";
import { routes } from "@/lib/constants/routes";
import { getInstagramConnection } from "@/services/instagram.service";
import { getScheduledReel, getStudioOptions } from "@/services/studio.service";

export const metadata: Metadata = { title: "Edit Reel · Content Studio" };
export const instant = false;

export default async function StudioReelDetailPage({ params }: PageProps<"/admin/studio/[id]">) {
  await requireAdmin();
  const { id } = await params;
  const [detail, options, connection] = await Promise.all([
    getScheduledReel(id),
    getStudioOptions(),
    getInstagramConnection(),
  ]);
  if (!detail) notFound();

  const canPublish = Boolean(
    connection.usable &&
      connection.account?.permissions.includes(CONTENT_PUBLISH_PERMISSION),
  );

  return (
    <PageContainer
      title={detail.reel.title || "Untitled Reel"}
      description="Configure caption, hashtags, publish schedule (IST), affiliate product, and automatic comment-to-DM activation."
      actions={
        <Link
          href={routes.admin.studio}
          className={buttonVariants({ variant: "secondary", size: "sm" })}
        >
          <ArrowLeft className="size-4" aria-hidden />
          Back to Studio
        </Link>
      }
    >
      <ReelEditorForm
        reel={detail.reel}
        previewUrl={detail.previewUrl}
        logs={detail.logs}
        products={options.products}
        links={options.links}
        automationsEnabled={options.automationsEnabled}
        canPublish={canPublish}
      />
    </PageContainer>
  );
}
