import { Camera } from "lucide-react";
import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { routes } from "@/lib/constants/routes";

/** Shown by Instagram-dependent pages until the account is configured. */
export function InstagramNotConnected({ feature }: { feature: string }) {
  return (
    <EmptyState
      icon={Camera}
      title="Instagram not connected"
      description={`${feature} needs a connected Instagram professional account. Connect it on the Instagram page.`}
      action={
        <Link
          href={routes.admin.instagram}
          className={buttonVariants({ variant: "secondary", size: "sm" })}
        >
          Open Instagram
        </Link>
      }
    />
  );
}
