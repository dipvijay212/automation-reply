"use client";

import { Archive, ArchiveRestore, Copy, Pause, Pencil, Play } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  duplicateAutomationAction,
  setAutomationActiveAction,
  setAutomationArchivedAction,
} from "@/lib/automations/actions";
import { automationStatus } from "@/lib/automations/form-state";
import { routes } from "@/lib/constants/routes";
import { callAction } from "@/lib/utils/call-action";
import type { ActionResult } from "@/types/action";
import type { Tables } from "@/types/database";

/** Edit, pause or resume, duplicate, archive or restore. */
export function AutomationActions({
  automation,
  compact = false,
}: {
  automation: Pick<Tables<"automations">, "id" | "name" | "is_enabled" | "archived_at">;
  /** Icons only, for table rows. */
  compact?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const { id, name } = automation;
  const status = automationStatus(automation);

  function run<T>(action: () => Promise<ActionResult<T>>, done?: (data: T) => void) {
    startTransition(async () => {
      const result = await callAction(action);
      setConfirming(false);
      if (!result.ok) return void toast.error(result.error, { duration: 10_000 });
      toast.success(result.message);
      done?.(result.data);
      router.refresh();
    });
  }

  const size = compact ? "icon-sm" : "md";
  const variant = compact ? "ghost" : "secondary";
  const action = (label: string, Icon: typeof Pause, onClick: () => void) => (
    <Button
      variant={variant}
      size={size}
      disabled={pending}
      aria-label={`${label} ${name}`}
      title={label}
      onClick={onClick}
    >
      <Icon className="size-4" aria-hidden />
      {compact ? null : label}
    </Button>
  );

  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {status === "archived" ? null : (
        <>
          <Link
            href={routes.admin.automationEdit(id)}
            aria-label={`Edit ${name}`}
            title="Edit"
            className={buttonVariants({ variant, size })}
          >
            <Pencil className="size-4" aria-hidden />
            {compact ? null : "Edit"}
          </Link>
          {status === "active"
            ? action("Pause", Pause, () => run(() => setAutomationActiveAction(id, false)))
            : action("Resume", Play, () =>
                run(
                  () => setAutomationActiveAction(id, true),
                  ({ warnings }) => warnings.forEach((warning) => toast.warning(warning)),
                ),
              )}
        </>
      )}
      {action("Duplicate", Copy, () =>
        run(
          () => duplicateAutomationAction(id),
          (copy) => router.push(routes.admin.automationEdit(copy.id)),
        ),
      )}
      {status === "archived"
        ? action("Restore", ArchiveRestore, () => run(() => setAutomationArchivedAction(id, false)))
        : action("Archive", Archive, () => setConfirming(true))}
      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => run(() => setAutomationArchivedAction(id, true))}
        loading={pending}
        title={`Archive “${name}”?`}
        description="It stops reacting to comments. Its history stays, and you can restore it later."
        confirmLabel="Archive"
      />
    </span>
  );
}
