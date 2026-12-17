"use client";

import { Bot, Clapperboard, ExternalLink, ImageIcon, Link2 } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { FormField } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { Pagination } from "@/components/ui/pagination";
import { Select } from "@/components/ui/select";
import { routes } from "@/lib/constants/routes";
import {
  NO_MEDIA_FILTERS,
  hasMediaFilters,
  mediaKind,
  mediaListHref,
  mediaPreviewUrl,
} from "@/lib/instagram/media";
import { setMediaProductAction } from "@/lib/instagram/media-actions";
import { callAction } from "@/lib/utils/call-action";
import { formatDate } from "@/lib/utils/format";
import {
  MEDIA_KIND_LABELS,
  MEDIA_PAGE_SIZE,
  type MediaListParams,
} from "@/lib/validations/instagram-media";
import type { ProductOption } from "@/services/affiliate-links.service";
import type { MediaItem, MediaList } from "@/services/instagram-media.service";

/** Shown straight from Meta's servers. Its links stop working after a while. */
function MediaThumbnail({ media }: { media: MediaItem }) {
  const url = mediaPreviewUrl(media);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (!url || url === failedUrl) {
    return (
      <span className="flex h-16 w-12 items-center justify-center rounded-md border bg-surface-muted text-muted">
        <ImageIcon className="size-5" aria-hidden />
        <span className="sr-only">No preview</span>
      </span>
    );
  }
  return (
    <Image
      src={url}
      alt=""
      width={48}
      height={64}
      unoptimized
      referrerPolicy="no-referrer"
      onError={() => setFailedUrl(url)}
      className="h-16 w-12 rounded-md border bg-surface-muted object-cover"
    />
  );
}

function AutomationStatus({ media }: { media: MediaItem }) {
  const { enabled_automations: enabled, total_automations: total } = media;
  if (total === 0) return <Badge>None</Badge>;
  return (
    <div className="flex flex-col items-start gap-1">
      {enabled > 0 ? (
        <Badge tone="success">{enabled} enabled</Badge>
      ) : (
        <Badge tone="warning">Paused</Badge>
      )}
      {enabled > 0 && media.missing_since ? (
        <span className="text-xs text-warning">Post not found</span>
      ) : enabled > 0 && media.is_comment_enabled === false ? (
        <span className="text-xs text-warning">Comments are off</span>
      ) : null}
    </div>
  );
}

function ProductDialog({
  media,
  products,
  onClose,
}: {
  media: MediaItem;
  products: ProductOption[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [productId, setProductId] = useState(media.product_id ?? "");
  const [error, setError] = useState<string | null>(null);

  const options = products.map((p) => ({ value: p.id, label: `${p.name} (${p.product_code})` }));
  if (media.product_id && !products.some((p) => p.id === media.product_id)) {
    options.unshift({ value: media.product_id, label: `${media.product_name} (archived)` });
  }

  const save = () =>
    startTransition(async () => {
      setError(null);
      const result = await callAction(() => setMediaProductAction(media.id, productId || null));
      if (!result.ok) return setError(result.error);
      toast.success(result.message);
      onClose();
      router.refresh();
    });

  return (
    <Modal
      open
      onClose={pending ? () => undefined : onClose}
      title="Product for this post"
      description="This doesn't change automations: each one keeps its own product and link."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            onClick={save}
            loading={pending}
            disabled={productId === (media.product_id ?? "")}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error ? <Alert tone="danger" title={error} /> : null}
        <FormField label="Product" htmlFor="media-product">
          <Select
            id="media-product"
            value={productId}
            disabled={pending}
            onChange={(e) => setProductId(e.target.value)}
          >
            <option value="">No product</option>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </FormField>
      </div>
    </Modal>
  );
}

export function MediaResults({
  list,
  params,
  products,
}: {
  list: MediaList;
  params: MediaListParams;
  products: ProductOption[];
}) {
  const [editing, setEditing] = useState<MediaItem | null>(null);
  const filtered = hasMediaFilters(params);

  const columns: DataTableColumn<MediaItem>[] = [
    {
      id: "thumbnail",
      header: <span className="sr-only">Preview</span>,
      className: "w-16",
      cell: (row) => <MediaThumbnail media={row} />,
    },
    {
      id: "caption",
      header: "Caption",
      cell: (row) => (
        <div className="flex max-w-80 min-w-48 flex-col items-start gap-1">
          <p className="line-clamp-2 break-words" title={row.caption ?? undefined}>
            {row.caption ?? <span className="text-muted">No caption</span>}
          </p>
          {row.missing_since ? (
            <Badge
              tone="warning"
              title="Deleted, archived or no longer accessible. Its automations and history are kept."
            >
              Not found since {formatDate(row.missing_since)}
            </Badge>
          ) : null}
        </div>
      ),
    },
    {
      id: "published",
      header: "Published",
      cell: (row) => (
        <span className="whitespace-nowrap text-muted">
          {row.published_at ? formatDate(row.published_at) : "Unknown"}
        </span>
      ),
    },
    {
      id: "type",
      header: "Type",
      cell: (row) => <Badge>{MEDIA_KIND_LABELS[mediaKind(row)]}</Badge>,
    },
    {
      id: "product",
      header: "Product",
      cell: (row) => (
        <div className="flex min-w-36 flex-col items-start gap-1">
          {row.product_id ? (
            <>
              <Link
                href={routes.admin.product(row.product_id)}
                className="rounded-sm font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                {row.product_name}
              </Link>
              {row.product_archived_at ? <Badge tone="warning">Archived</Badge> : null}
            </>
          ) : null}
          <Button variant="link" size="sm" onClick={() => setEditing(row)}>
            <Link2 className="size-3.5" aria-hidden />
            {row.product_id ? "Change" : "Link product"}
          </Button>
        </div>
      ),
    },
    {
      id: "automation",
      header: "Automation",
      cell: (row) => <AutomationStatus media={row} />,
    },
    {
      id: "actions",
      header: <span className="sr-only">Actions</span>,
      align: "right",
      cell: (row) => (
        <div className="flex flex-col items-end gap-2">
          {row.permalink && !row.missing_since ? (
            <a
              href={row.permalink}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({ variant: "ghost", size: "sm" })}
            >
              <ExternalLink className="size-4" aria-hidden />
              Open on Instagram
            </a>
          ) : null}
          {row.missing_since && row.total_automations === 0 ? null : (
            <Link
              href={
                row.total_automations === 0
                  ? routes.admin.automationNewForReel(row.id)
                  : routes.admin.automationsForReel(row.id)
              }
              className={buttonVariants({ variant: "secondary", size: "sm" })}
            >
              <Bot className="size-4" aria-hidden />
              Configure automation
            </Link>
          )}
        </div>
      ),
    },
  ];

  return (
    <>
      <DataTable
        caption="Instagram posts"
        columns={columns}
        rows={list.rows}
        getRowId={(row) => row.id}
        empty={{
          icon: Clapperboard,
          title: filtered ? "No matching posts" : "No posts yet",
          description: filtered
            ? "Try a different search or filter."
            : "Sync to load the reels and posts of the connected account.",
          action: filtered ? (
            <Link
              href={mediaListHref(params, { ...NO_MEDIA_FILTERS, page: 1 })}
              className={buttonVariants({ variant: "secondary" })}
            >
              Clear filters
            </Link>
          ) : undefined,
        }}
        footer={
          list.total > 0 ? (
            <Pagination
              page={list.page}
              pageCount={list.pageCount}
              total={list.total}
              pageSize={MEDIA_PAGE_SIZE}
              getPageHref={(page) => mediaListHref(params, { page })}
            />
          ) : undefined
        }
      />
      {editing ? (
        <ProductDialog
          key={editing.id}
          media={editing}
          products={products}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </>
  );
}
