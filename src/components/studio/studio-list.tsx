"use client";

import { Calendar, ExternalLink, Film, Trash2, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button, buttonVariants } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { Pagination } from "@/components/ui/pagination";
import { routes } from "@/lib/constants/routes";
import { confirmDeleteStagingVideoAction, rescheduleReelAction } from "@/lib/studio/actions";
import { callAction } from "@/lib/utils/call-action";
import { formatDateTime } from "@/lib/utils/format";
import {
  STUDIO_PAGE_SIZE,
  formatUtcIsoToIstInput,
  type StudioListParams,
} from "@/lib/validations/studio";
import type { ScheduledReelListItem } from "@/services/studio.service";

import { StudioCalendar } from "./studio-calendar";
import {
  AutomationActivationBadge,
  CloudinaryCleanupBadge,
  StudioStatusBadge,
} from "./studio-status-badge";

function buildStudioHref(params: StudioListParams, patch: Partial<StudioListParams>) {
  const next = { ...params, ...patch };
  const qs = new URLSearchParams();
  if (next.tab !== "queue") qs.set("tab", next.tab);
  if (next.tab === "calendar" && next.view !== "month") qs.set("view", next.view);
  if (next.tab === "calendar" && next.date) qs.set("date", next.date);
  if (next.q) qs.set("q", next.q);
  if (next.status) qs.set("status", next.status);
  if (next.page > 1) qs.set("page", String(next.page));
  const str = qs.toString();
  return str ? `${routes.admin.studio}?${str}` : routes.admin.studio;
}

function formatMb(bytes: number | null) {
  if (!bytes) return "—";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function StudioList({
  rows,
  total,
  page,
  pageCount,
  params,
}: {
  rows: ScheduledReelListItem[];
  total: number;
  page: number;
  pageCount: number;
  params: StudioListParams;
}) {
  const router = useRouter();
  const [rescheduling, setRescheduling] = useState<ScheduledReelListItem | null>(null);
  const [rescheduleValue, setRescheduleValue] = useState("");
  const [deleting, setDeleting] = useState<ScheduledReelListItem | null>(null);
  const [pending, startTransition] = useTransition();

  if (params.tab === "calendar") {
    return <StudioCalendar rows={rows} view={params.view} date={params.date} />;
  }

  const handleReschedule = () => {
    if (!rescheduling) return;
    startTransition(async () => {
      const result = await callAction(() =>
        rescheduleReelAction(rescheduling.id, rescheduleValue),
      );
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(result.message);
      setRescheduling(null);
      router.refresh();
    });
  };

  const handleConfirmDelete = () => {
    if (!deleting) return;
    startTransition(async () => {
      const result = await callAction(() => confirmDeleteStagingVideoAction(deleting.id));
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(result.message);
      setDeleting(null);
      router.refresh();
    });
  };

  const columns: DataTableColumn<ScheduledReelListItem>[] = [
    {
      id: "reel",
      header: "Reel",
      cell: (row) => (
        <div className="flex max-w-80 min-w-48 flex-col gap-1">
          <Link
            href={routes.admin.studioReel(row.id)}
            className="truncate font-medium hover:underline"
          >
            {row.title || row.caption?.slice(0, 60) || "Untitled Reel"}
          </Link>
          <p className="line-clamp-1 text-xs text-muted">
            {row.caption || "No caption yet"}
          </p>
          {row.last_error ? (
            <p className="line-clamp-1 text-xs text-danger" title={row.last_error}>
              {row.last_error}
            </p>
          ) : null}
        </div>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: (row) => <StudioStatusBadge status={row.status} />,
    },
    {
      id: "timing",
      header: params.tab === "published" ? "Published (IST)" : "Scheduled (IST)",
      cell: (row) => (
        <span className="whitespace-nowrap text-sm text-muted">
          {row.published_at
            ? formatDateTime(row.published_at)
            : row.scheduled_for
              ? formatDateTime(row.scheduled_for)
              : "Not scheduled"}
        </span>
      ),
    },
    {
      id: "product",
      header: "Product",
      cell: (row) =>
        row.product ? (
          <Link
            href={routes.admin.product(row.product.id)}
            className="text-sm font-medium hover:underline"
          >
            {row.product.name}
          </Link>
        ) : (
          <span className="text-xs text-muted">None</span>
        ),
    },
    {
      id: "automation",
      header: "DM Auto",
      cell: (row) => (
        <AutomationActivationBadge
          requested={row.auto_enable_automation}
          status={row.automation_activation_status}
        />
      ),
    },
    {
      id: "video",
      header: "Cloudinary",
      cell: (row) => (
        <div className="flex flex-col items-start gap-1">
          <CloudinaryCleanupBadge
            hasPublicId={Boolean(row.cloudinary_public_id)}
            deletedAt={row.cloudinary_deleted_at}
            deleteAfter={row.cloudinary_delete_after}
          />
          <span className="text-xs text-muted">{formatMb(row.cloudinary_bytes)}</span>
        </div>
      ),
    },
    {
      id: "actions",
      header: <span className="sr-only">Actions</span>,
      align: "right",
      cell: (row) => (
        <div className="flex items-center justify-end gap-2">
          {row.permalink ? (
            <a
              href={row.permalink}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({ variant: "ghost", size: "sm" })}
            >
              <ExternalLink className="size-4" aria-hidden />
              IG
            </a>
          ) : null}
          {["scheduled", "failed"].includes(row.status) &&
          row.cloudinary_public_id &&
          !row.cloudinary_deleted_at ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setRescheduling(row);
                setRescheduleValue(formatUtcIsoToIstInput(row.scheduled_for));
              }}
            >
              <Calendar className="size-4" aria-hidden />
              Reschedule
            </Button>
          ) : null}
          {params.tab === "cleanup" &&
          row.cloudinary_public_id &&
          !row.cloudinary_deleted_at &&
          ["cancelled", "uploading"].includes(row.status) ? (
            <Button variant="danger" size="sm" onClick={() => setDeleting(row)}>
              <Trash2 className="size-4" aria-hidden />
              Delete video
            </Button>
          ) : null}
          <Link
            href={routes.admin.studioReel(row.id)}
            className={buttonVariants({ variant: "secondary", size: "sm" })}
          >
            {row.status === "published" ? "View" : "Edit"}
          </Link>
        </div>
      ),
    },
  ];

  return (
    <>
      <DataTable
        caption="Scheduled and published Reels"
        columns={columns}
        rows={rows}
        getRowId={(row) => row.id}
        empty={{
          icon: Film,
          title: params.tab === "cleanup" ? "No videos awaiting manual cleanup" : "No reels here yet",
          description:
            params.tab === "cleanup"
              ? "Cancelled and abandoned uploads stay here until you explicitly confirm Cloudinary deletion."
              : "Bulk upload MP4 or MOV videos to stage, caption, link products, and schedule.",
          action:
            params.tab === "cleanup" ? undefined : (
              <Link href={routes.admin.studioUpload} className={buttonVariants()}>
                <Upload className="size-4" aria-hidden />
                Bulk upload Reels
              </Link>
            ),
        }}
        footer={
          total > 0 ? (
            <Pagination
              page={page}
              pageCount={pageCount}
              total={total}
              pageSize={STUDIO_PAGE_SIZE}
              getPageHref={(p) => buildStudioHref(params, { page: p })}
            />
          ) : undefined
        }
      />

      {rescheduling ? (
        <Modal
          open
          onClose={() => setRescheduling(null)}
          title="Reschedule Reel"
          description="Choose a new publishing date & time in Asia/Kolkata (IST)."
          footer={
            <>
              <Button variant="secondary" onClick={() => setRescheduling(null)}>
                Cancel
              </Button>
              <Button loading={pending} onClick={handleReschedule}>
                Save schedule
              </Button>
            </>
          }
        >
          <FormField label="Publish date & time (IST)" htmlFor="quick-reschedule">
            <Input
              id="quick-reschedule"
              type="datetime-local"
              value={rescheduleValue}
              onChange={(e) => setRescheduleValue(e.target.value)}
            />
          </FormField>
        </Modal>
      ) : null}

      {deleting ? (
        <Modal
          open
          onClose={() => setDeleting(null)}
          title="Confirm Cloudinary video deletion?"
          description="This permanently deletes the temporary staging video from Cloudinary. Publishing metadata and history remain in Supabase."
          footer={
            <>
              <Button variant="secondary" onClick={() => setDeleting(null)}>
                Keep video
              </Button>
              <Button variant="danger" loading={pending} onClick={handleConfirmDelete}>
                Delete from Cloudinary
              </Button>
            </>
          }
        >
          <p className="text-sm text-muted">
            Asset: <code className="text-xs">{deleting.cloudinary_public_id}</code> (
            {formatMb(deleting.cloudinary_bytes)}).
          </p>
        </Modal>
      ) : null}
    </>
  );
}
