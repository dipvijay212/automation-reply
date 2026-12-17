"use client";

import { Eye, MessageSquare, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";

import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Pagination } from "@/components/ui/pagination";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  NON_RETRYABLE_FAILURE_REASONS,
  QUEUE_STATUSES,
} from "@/lib/constants/domain";
import { routes } from "@/lib/constants/routes";
import { retryFailedMessageAction, reviewMessageAction } from "@/lib/messages/actions";
import { callAction } from "@/lib/utils/call-action";
import { formatDateTime } from "@/lib/utils/format";
import {
  MESSAGE_PAGE_SIZE,
  messageListHref,
  type MessageListParams,
  type ReviewOutcome,
} from "@/lib/validations/messages";
import type {
  MessageItem,
  MessageList,
  MessageProductOption,
} from "@/services/messages.service";

const messageText = ({ payload }: MessageItem) =>
  typeof payload === "object" && !Array.isArray(payload) && typeof payload.text === "string"
    ? payload.text
    : "";

const publicReplyText = ({ payload }: MessageItem) =>
  typeof payload === "object" &&
  !Array.isArray(payload) &&
  typeof payload.public_reply_text === "string"
    ? payload.public_reply_text
    : null;

function acceptanceSummary(row: MessageItem): { tone: BadgeTone; label: string } {
  if (row.status === "accepted" && row.meta_message_id) {
    return { tone: "success", label: "Accepted by Meta" };
  }
  if (row.status === "accepted" && row.review_outcome === "confirmed_sent") {
    return { tone: "success", label: "Confirmed by admin" };
  }
  if (row.status === "uncertain") {
    return { tone: "warning", label: "Unclear — review" };
  }
  if (row.status === "failed") {
    return { tone: "danger", label: "Not accepted" };
  }
  if (row.status === "cancelled" || row.status === "expired") {
    return { tone: "neutral", label: "Not sent" };
  }
  return { tone: "info", label: "Pending" };
}

function isRetryEligible(row: MessageItem): { eligible: boolean; reason?: string } {
  if (row.status !== "failed") return { eligible: false };
  if (
    row.reason_code &&
    (NON_RETRYABLE_FAILURE_REASONS as readonly string[]).includes(row.reason_code)
  ) {
    return { eligible: false, reason: "Permanent Meta/window failure" };
  }
  if (row.attempts >= 10) {
    return { eligible: false, reason: "Max 10 attempts reached" };
  }
  if (row.expires_at && new Date(row.expires_at) <= new Date()) {
    return { eligible: false, reason: "7-day reply window expired" };
  }
  return { eligible: true };
}

function reelTitle(row: MessageItem): string {
  const reel = row.automation?.reel;
  if (!reel) return "—";
  const line = reel.caption?.trim().split("\n")[0];
  if (line) return line.length > 36 ? `${line.slice(0, 36)}…` : line;
  return reel.ig_media_id;
}

export function MessageFilter({
  params,
  products,
}: {
  params: MessageListParams;
  products: MessageProductOption[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const navigate = (next: Partial<MessageListParams>) =>
    startTransition(() =>
      router.replace(messageListHref({ ...params, ...next, page: 1 }), { scroll: false }),
    );

  const hasFilters = Boolean(params.q || params.status || params.type || params.product);

  return (
    <div className="flex flex-wrap items-center gap-2.5" aria-busy={pending}>
      <SearchInput
        label="Search jobs"
        placeholder="Search comment ID, keyword, message ID or error…"
        value={params.q ?? ""}
        onSearch={(value) => navigate({ q: value || undefined })}
        className="w-full sm:w-72"
      />
      <Select
        aria-label="Processing status"
        className="w-40"
        value={params.status ?? ""}
        onChange={(e) =>
          navigate({ status: (e.target.value || undefined) as MessageListParams["status"] })
        }
      >
        <option value="">All statuses</option>
        {QUEUE_STATUSES.map((status) => (
          <option key={status} value={status}>
            {status.charAt(0).toUpperCase() + status.slice(1)}
          </option>
        ))}
      </Select>
      <Select
        aria-label="Reply type"
        className="w-40"
        value={params.type ?? ""}
        onChange={(e) =>
          navigate({ type: (e.target.value || undefined) as MessageListParams["type"] })
        }
      >
        <option value="">All types</option>
        <option value="private_reply">Private DM reply</option>
        <option value="comment_reply">Public comment reply</option>
      </Select>
      <Select
        aria-label="Product"
        className="w-48"
        value={params.product ?? ""}
        onChange={(e) => navigate({ product: e.target.value || undefined })}
      >
        <option value="">All products</option>
        {products.map((p) => (
          <option key={p.id} value={p.id}>
            {p.product_code} · {p.name}
          </option>
        ))}
      </Select>
      {hasFilters ? (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => router.replace(routes.admin.messages, { scroll: false })}
        >
          Clear
        </Button>
      ) : null}
      {pending ? <Spinner className="size-4" label="Updating messages" /> : null}
    </div>
  );
}

export function MessageResults({ list, params }: { list: MessageList; params: MessageListParams }) {
  const router = useRouter();
  const [inspecting, setInspecting] = useState<MessageItem | null>(null);
  const [reviewing, setReviewing] = useState<MessageItem | null>(null);
  const [retrying, setRetrying] = useState<MessageItem | null>(null);
  const [retryPending, startRetry] = useTransition();

  function confirmRetry() {
    if (!retrying) return;
    const id = retrying.id;
    startRetry(async () => {
      const result = await callAction(() => retryFailedMessageAction(id));
      setRetrying(null);
      if (!result.ok) return void toast.error(result.error, { duration: 10_000 });
      toast.success(result.message);
      router.refresh();
    });
  }

  const columns: DataTableColumn<MessageItem>[] = [
    {
      id: "comment",
      header: "Comment & keyword",
      cell: (row) => (
        <div className="max-w-52 min-w-36">
          <p className="font-mono text-xs break-all" title={row.comment_id}>
            {row.comment_id}
          </p>
          <p className="text-xs text-muted">
            {row.message_type === "private_reply" ? "Private DM" : "Public reply"}
            {row.matched_keyword ? ` · “${row.matched_keyword}”` : ""}
          </p>
        </div>
      ),
    },
    {
      id: "context",
      header: "Reel & product",
      cell: (row) => (
        <div className="max-w-56 min-w-36 text-xs">
          {row.product ? (
            <Link href={routes.admin.product(row.product.id)} className="font-medium underline">
              {row.product.product_code} · {row.product.name}
            </Link>
          ) : (
            <span className="text-muted">No product</span>
          )}
          <p className="truncate text-muted" title={reelTitle(row)}>
            {row.automation?.reel?.permalink ? (
              <a
                href={row.automation.reel.permalink}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:underline"
              >
                {reelTitle(row)}
              </a>
            ) : (
              reelTitle(row)
            )}
          </p>
        </div>
      ),
    },
    {
      id: "status",
      header: "Processing & API status",
      cell: (row) => {
        const api = acceptanceSummary(row);
        return (
          <div className="flex max-w-60 flex-col items-start gap-1">
            <div className="flex flex-wrap items-center gap-1">
              <StatusBadge status={row.status} />
              <Badge tone={api.tone}>{api.label}</Badge>
            </div>
            <p className="text-xs text-muted">
              Attempts: {row.attempts}/{row.max_attempts}
            </p>
            {row.last_error ? (
              <span className="line-clamp-2 text-xs text-muted" title={row.last_error}>
                {row.last_error}
              </span>
            ) : null}
          </div>
        );
      },
    },
    {
      id: "timestamps",
      header: "Created / Completed",
      cell: (row) => (
        <div className="text-xs whitespace-nowrap">
          <p>{formatDateTime(row.created_at)}</p>
          <p className="text-muted">
            {row.completed_at ? formatDateTime(row.completed_at) : "In progress / waiting"}
          </p>
        </div>
      ),
    },
    {
      id: "actions",
      header: <span className="sr-only">Actions</span>,
      align: "right",
      cell: (row) => {
        const retry = isRetryEligible(row);
        return (
          <div className="flex justify-end gap-1.5">
            {row.status === "uncertain" ? (
              <Button variant="secondary" size="sm" onClick={() => setReviewing(row)}>
                Review
              </Button>
            ) : null}
            {retry.eligible ? (
              <Button variant="secondary" size="sm" onClick={() => setRetrying(row)}>
                <RotateCcw className="size-3.5" aria-hidden />
                Retry
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Inspect job ${row.comment_id}`}
              onClick={() => setInspecting(row)}
            >
              <Eye className="size-4" aria-hidden />
              Details
            </Button>
          </div>
        );
      },
    },
  ];

  const hasFilters = Boolean(params.q || params.status || params.type || params.product);

  return (
    <>
      <DataTable
        caption="Messages"
        columns={columns}
        rows={list.rows}
        getRowId={(row) => row.id}
        empty={{
          icon: MessageSquare,
          title: hasFilters ? "No matching jobs" : "No message jobs yet",
          description: hasFilters
            ? "Try changing or clearing your filters."
            : "Replies appear here when a comment matches an active automation.",
        }}
        footer={
          list.total > 0 ? (
            <Pagination
              page={list.page}
              pageCount={list.pageCount}
              total={list.total}
              pageSize={MESSAGE_PAGE_SIZE}
              getPageHref={(page) => messageListHref({ ...params, page })}
            />
          ) : undefined
        }
      />

      {inspecting ? (
        <JobDetailModal
          job={inspecting}
          onClose={() => setInspecting(null)}
          onRetry={() => {
            setInspecting(null);
            setRetrying(inspecting);
          }}
          onReview={() => {
            setInspecting(null);
            setReviewing(inspecting);
          }}
        />
      ) : null}

      {reviewing ? <ReviewDialog message={reviewing} onClose={() => setReviewing(null)} /> : null}

      <ConfirmDialog
        open={retrying !== null}
        onClose={() => setRetrying(null)}
        onConfirm={confirmRetry}
        loading={retryPending}
        tone="default"
        title="Retry this failed job?"
        description="Checks that automations are on, the Instagram connection is healthy, the product/link is still approved, and Meta's 7-day window has not expired before queuing 1 more attempt."
        confirmLabel="Queue retry"
      />
    </>
  );
}

function DetailRow({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-muted">{term}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function JobDetailModal({
  job,
  onClose,
  onRetry,
  onReview,
}: {
  job: MessageItem;
  onClose: () => void;
  onRetry: () => void;
  onReview: () => void;
}) {
  const api = acceptanceSummary(job);
  const retry = isRetryEligible(job);
  const followUp = publicReplyText(job);

  return (
    <Modal
      open
      onClose={onClose}
      title="Job details"
      description="Operational job state and sanitized attempt metadata."
      size="lg"
      footer={
        <>
          {job.status === "uncertain" ? (
            <Button variant="secondary" onClick={onReview}>
              Review uncertain job
            </Button>
          ) : null}
          {retry.eligible ? (
            <Button variant="secondary" onClick={onRetry}>
              <RotateCcw className="size-4" aria-hidden />
              Retry job
            </Button>
          ) : null}
          <Button onClick={onClose}>Close</Button>
        </>
      }
    >
      <div className="flex flex-col gap-5 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={job.status} />
          <Badge tone={api.tone}>{api.label}</Badge>
          {job.status === "failed" && !retry.eligible && retry.reason ? (
            <span className="text-xs text-muted">Not retryable: {retry.reason}</span>
          ) : null}
        </div>

        <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-[max-content_1fr]">
          <DetailRow term="Job ID">
            <span className="font-mono text-xs">{job.id}</span>
          </DetailRow>
          <DetailRow term="Comment ID">
            <span className="font-mono text-xs">{job.comment_id}</span>
          </DetailRow>
          <DetailRow term="Type">
            {job.message_type === "private_reply" ? "Private DM reply" : "Public comment reply"}
          </DetailRow>
          <DetailRow term="Trigger keyword">
            {job.matched_keyword ? (
              <Badge tone="neutral">{job.matched_keyword}</Badge>
            ) : (
              job.automation?.trigger_keywords.join(", ") || "—"
            )}
          </DetailRow>
          <DetailRow term="Reel">
            {job.automation?.reel ? (
              job.automation.reel.permalink ? (
                <a
                  href={job.automation.reel.permalink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline"
                >
                  {reelTitle(job)}
                </a>
              ) : (
                reelTitle(job)
              )
            ) : (
              "—"
            )}
          </DetailRow>
          <DetailRow term="Product">
            {job.product ? (
              <Link href={routes.admin.product(job.product.id)} className="underline">
                {job.product.product_code} · {job.product.name}
              </Link>
            ) : (
              "—"
            )}
          </DetailRow>
          <DetailRow term="Automation">
            {job.automation ? (
              <Link href={routes.admin.automation(job.automation.id)} className="underline">
                {job.automation.name}
              </Link>
            ) : (
              "Deleted"
            )}
          </DetailRow>
          <DetailRow term="Attempts">
            {job.attempts} of {job.max_attempts}
          </DetailRow>
          <DetailRow term="Meta message ID">
            <span className="font-mono text-xs">{job.meta_message_id ?? "—"}</span>
          </DetailRow>
          <DetailRow term="Reason code">
            <span className="font-mono text-xs">{job.reason_code ?? "—"}</span>
          </DetailRow>
          <DetailRow term="Last error">{job.last_error ?? "—"}</DetailRow>
          <DetailRow term="Created">{formatDateTime(job.created_at)}</DetailRow>
          <DetailRow term="Completed">
            {job.completed_at ? formatDateTime(job.completed_at) : "—"}
          </DetailRow>
          <DetailRow term="Reply deadline">
            {job.expires_at ? formatDateTime(job.expires_at) : "—"}
          </DetailRow>
          {job.reviewed_at ? (
            <DetailRow term="Admin review">
              {job.review_outcome} ({formatDateTime(job.reviewed_at)})
            </DetailRow>
          ) : null}
        </dl>

        <div className="space-y-2">
          <p className="text-xs font-medium text-muted">Message payload</p>
          <p className="rounded-lg bg-surface-muted p-3 text-xs break-words whitespace-pre-wrap">
            {messageText(job)}
          </p>
          {followUp ? (
            <>
              <p className="text-xs font-medium text-muted">Queued public comment reply</p>
              <p className="rounded-lg bg-surface-muted p-3 text-xs break-words whitespace-pre-wrap">
                {followUp}
              </p>
            </>
          ) : null}
        </div>

        <div className="space-y-2">
          <p className="text-xs font-medium text-muted">Attempt history ({job.logs.length})</p>
          {job.logs.length === 0 ? (
            <p className="text-xs text-muted">No outbound API attempts recorded yet.</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {job.logs.map((log) => (
                <li key={log.id} className="flex flex-col gap-1 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <StatusBadge status={log.status} />
                      {log.error_code ? (
                        <span className="font-mono text-muted">{log.error_code}</span>
                      ) : null}
                    </div>
                    <span className="text-muted">{formatDateTime(log.created_at)}</span>
                  </div>
                  {log.error_message ? <p>{log.error_message}</p> : null}
                  {log.details ? (
                    <pre className="overflow-x-auto rounded bg-surface-muted p-2 text-[11px]">
                      {JSON.stringify(log.details, null, 2)}
                    </pre>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  );
}

function ReviewDialog({ message, onClose }: { message: MessageItem; onClose: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const isPrivate = message.message_type === "private_reply";
  const review = (outcome: ReviewOutcome) =>
    startTransition(async () => {
      const result = await callAction(() => reviewMessageAction(message.id, outcome));
      if (!result.ok) return void toast.error(result.error, { duration: 10_000 });
      toast.success(result.message);
      onClose();
      router.refresh();
    });
  return (
    <Modal
      open
      onClose={onClose}
      title="Was this message sent?"
      description="Meta didn't give a clear answer, so only you can tell. Never resend without checking Instagram first."
    >
      <div className="flex flex-col gap-4 text-sm">
        <p className="rounded-lg bg-surface-muted p-3 break-words whitespace-pre-wrap">
          {messageText(message)}
        </p>
        <p>
          {isPrivate
            ? "Open Instagram and look for it in your inbox, around "
            : "Open the post on Instagram and look for this reply under the comment, around "}
          {formatDateTime(message.completed_at ?? message.created_at)}.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" loading={pending} onClick={() => review("confirmed_sent")}>
            It&apos;s there
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={pending}
            onClick={() => review("not_sent")}
          >
            Not there, leave it
          </Button>
          <Button
            variant="danger"
            size="sm"
            disabled={pending}
            onClick={() => review("send_again")}
          >
            Not there, send again
          </Button>
        </div>
        <p className="text-xs text-muted">
          Only send it again if you&apos;re sure it isn&apos;t there. Otherwise the person could get
          it twice.
        </p>
      </div>
    </Modal>
  );
}
