"use client";

import { Archive, ArchiveRestore, Copy, Eye, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DropdownMenu, MenuItem, MenuSeparator } from "@/components/ui/dropdown-menu";
import { Modal } from "@/components/ui/modal";
import { Spinner } from "@/components/ui/spinner";
import { routes } from "@/lib/constants/routes";
import {
  archiveProductAction,
  deleteProductAction,
  duplicateProductAction,
  getArchiveImpactAction,
  restoreProductAction,
} from "@/lib/products/actions";
import { callAction } from "@/lib/utils/call-action";
import type { ArchiveImpact } from "@/services/products.service";

export type ProductActionTarget = {
  id: string;
  name: string;
  product_code: string;
  archived_at: string | null;
};

type Dialog = "archive" | "delete" | null;

/**
 * Product operations with their confirmations. Archiving first checks for
 * active automations and warns (offering to pause them); deleting is offered
 * only for archived products and the database refuses it when automations or
 * click history depend on the product.
 */
function useProductActions(product: ProductActionTarget, afterDelete?: string) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [impact, setImpact] = useState<ArchiveImpact | null>(null);
  const [impactError, setImpactError] = useState<string | null>(null);
  const [pauseAutomations, setPauseAutomations] = useState(true);

  function done(message: string | undefined, href?: string) {
    if (message) toast.success(message);
    if (href) router.push(href);
    else router.refresh();
  }

  function duplicate() {
    startTransition(async () => {
      const result = await callAction(() => duplicateProductAction(product.id));
      if (!result.ok) return void toast.error(result.error);
      done(result.message, routes.admin.productEdit(result.data.id));
    });
  }

  function openArchive() {
    setDialog("archive");
    setImpact(null);
    setImpactError(null);
    setPauseAutomations(true);
    void callAction(() => getArchiveImpactAction(product.id)).then((result) => {
      if (result.ok) setImpact(result.data);
      else setImpactError(result.error);
    });
  }

  function archive() {
    startTransition(async () => {
      const pause = (impact?.activeAutomations.length ?? 0) > 0 && pauseAutomations;
      const result = await callAction(() => archiveProductAction(product.id, pause));
      if (!result.ok) return void toast.error(result.error);
      setDialog(null);
      done(result.message);
    });
  }

  function restore() {
    startTransition(async () => {
      const result = await callAction(() => restoreProductAction(product.id));
      if (!result.ok) return void toast.error(result.error);
      done(result.message);
    });
  }

  function remove() {
    startTransition(async () => {
      const result = await callAction(() => deleteProductAction(product.id));
      setDialog(null);
      if (!result.ok) return void toast.error(result.error, { duration: 8000 });
      done(result.message, afterDelete);
    });
  }

  const automations = impact?.activeAutomations ?? [];
  const dialogs = (
    <>
      <Modal
        open={dialog === "archive"}
        onClose={() => !pending && setDialog(null)}
        title={`Archive ${product.name}?`}
        description="Archived products are hidden from the public page and become inactive and unpublished. You can restore them later."
        size="md"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setDialog(null)}
              disabled={pending}
              autoFocus
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={archive}
              loading={pending}
              disabled={impact === null && impactError === null}
            >
              Archive product
            </Button>
          </>
        }
      >
        {impact === null && impactError === null ? (
          <p className="flex items-center gap-2 text-sm text-muted">
            <Spinner className="size-4" /> Checking automations…
          </p>
        ) : null}
        {impactError ? (
          <Alert tone="warning" title="Couldn't check automations">
            {impactError} Archiving won&apos;t pause any automations.
          </Alert>
        ) : null}
        {automations.length > 0 ? (
          <div className="flex flex-col gap-3">
            <Alert
              tone="warning"
              title={`${automations.length} active automation${automations.length === 1 ? " uses" : "s use"} this product`}
            >
              <ul className="mt-1 list-disc pl-4">
                {automations.map((a) => (
                  <li key={a.id}>{a.name}</li>
                ))}
              </ul>
              <p className="mt-2">
                Unless paused, they keep replying with this product&apos;s link after it&apos;s
                archived.
              </p>
            </Alert>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-brand"
                checked={pauseAutomations}
                onChange={(e) => setPauseAutomations(e.target.checked)}
                disabled={pending}
              />
              Pause {automations.length === 1 ? "this automation" : "these automations"} too
            </label>
          </div>
        ) : null}
        {impact && automations.length === 0 ? (
          <p className="text-sm text-muted">No active automations use this product.</p>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={dialog === "delete"}
        onClose={() => setDialog(null)}
        onConfirm={remove}
        loading={pending}
        tone="danger"
        title={`Delete ${product.product_code} permanently?`}
        description="This deletes the product, its affiliate links and its image. It can't be undone. Products used by automations or with click history can't be deleted; keep those archived."
        confirmLabel="Delete permanently"
      />
    </>
  );

  return {
    pending,
    dialogs,
    duplicate,
    openArchive,
    restore,
    openDelete: () => setDialog("delete"),
  };
}

/** Row/card menu: view, edit, duplicate, archive or restore, delete. */
export function ProductActionsMenu({ product }: { product: ProductActionTarget }) {
  const actions = useProductActions(product);
  return (
    <>
      <DropdownMenu
        triggerLabel={`Actions for ${product.name}`}
        trigger={
          actions.pending ? (
            <Spinner className="size-4" />
          ) : (
            <MoreHorizontal className="size-4" aria-hidden />
          )
        }
        triggerClassName={buttonVariants({ variant: "ghost", size: "icon-sm" })}
        align="end"
      >
        <MenuItem href={routes.admin.product(product.id)} icon={<Eye className="size-4" />}>
          View details
        </MenuItem>
        <MenuItem href={routes.admin.productEdit(product.id)} icon={<Pencil className="size-4" />}>
          Edit
        </MenuItem>
        <MenuItem onSelect={actions.duplicate} icon={<Copy className="size-4" />}>
          Duplicate
        </MenuItem>
        <MenuSeparator />
        {product.archived_at ? (
          <>
            <MenuItem onSelect={actions.restore} icon={<ArchiveRestore className="size-4" />}>
              Restore
            </MenuItem>
            <MenuItem
              onSelect={actions.openDelete}
              tone="danger"
              icon={<Trash2 className="size-4" />}
            >
              Delete permanently
            </MenuItem>
          </>
        ) : (
          <MenuItem
            onSelect={actions.openArchive}
            tone="danger"
            icon={<Archive className="size-4" />}
          >
            Archive
          </MenuItem>
        )}
      </DropdownMenu>
      {actions.dialogs}
    </>
  );
}

/** Button bar for the details page. */
export function ProductActionButtons({ product }: { product: ProductActionTarget }) {
  const actions = useProductActions(product, routes.admin.products);
  return (
    <>
      <Link
        href={routes.admin.productEdit(product.id)}
        className={buttonVariants({ variant: "primary" })}
      >
        <Pencil className="size-4" aria-hidden />
        Edit
      </Link>
      <Button variant="secondary" onClick={actions.duplicate} disabled={actions.pending}>
        <Copy className="size-4" aria-hidden />
        Duplicate
      </Button>
      {product.archived_at ? (
        <>
          <Button variant="secondary" onClick={actions.restore} loading={actions.pending}>
            <ArchiveRestore className="size-4" aria-hidden />
            Restore
          </Button>
          <Button variant="danger" onClick={actions.openDelete} disabled={actions.pending}>
            <Trash2 className="size-4" aria-hidden />
            Delete
          </Button>
        </>
      ) : (
        <Button variant="secondary" onClick={actions.openArchive} disabled={actions.pending}>
          <Archive className="size-4" aria-hidden />
          Archive
        </Button>
      )}
      {actions.dialogs}
    </>
  );
}
