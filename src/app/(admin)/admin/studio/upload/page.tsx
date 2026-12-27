import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";

import { PageContainer } from "@/components/layout/page-container";
import { BulkUploadClient } from "@/components/studio/bulk-upload-client";
import { buttonVariants } from "@/components/ui/button";
import { requireAdmin } from "@/lib/auth/dal";
import { isCloudinaryConfigured } from "@/lib/cloudinary/server";
import { routes } from "@/lib/constants/routes";
import { getInstagramConnection } from "@/services/instagram.service";

export const metadata: Metadata = { title: "Bulk Upload Reels · Content Studio" };
export const instant = false;

export default async function StudioUploadPage() {
  await requireAdmin();
  const { account } = await getInstagramConnection();
  const cloudinaryOk = isCloudinaryConfigured();

  const disabledReason = !account
    ? "Connect your Instagram account before uploading Reels."
    : !cloudinaryOk
      ? "Configure Cloudinary environment variables (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET) before uploading."
      : undefined;

  return (
    <PageContainer
      title="Bulk Upload Reels"
      description="Upload multiple MP4 or MOV videos directly to temporary Cloudinary staging. Files auto-delete 24 hours after verified Instagram publication."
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
      <BulkUploadClient disabled={Boolean(disabledReason)} disabledReason={disabledReason} />
    </PageContainer>
  );
}
