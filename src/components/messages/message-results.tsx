"use client";

import { MessageSquare } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Pagination } from "@/components/ui/pagination";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { QUEUE_STATUSES } from "@/lib/constants/domain";
import { routes } from "@/lib/constants/routes";
import { reviewMessageAction } from "@/lib/messages/actions";
import { callAction } from "@/lib/utils/call-action";
import { formatDateTime } from "@/lib/utils/format";
import {
  MESSAGE_PAGE_SIZE,
  messageListHref,
  messageListParamsSchema,
  type MessageListParams,
  type ReviewOutcome,
} from "@/lib/validations/messages";
import type { MessageItem, MessageList } from "@/services/messages.service";

const messageText = ({ payload }: MessageItem) =>
  typeof payload === "object" && !Array.isArray(payload) && typeof payload.text === "string"
    ? payload.text
    : "";

export function MessageFilter({ params }: { params: MessageListParams }) {
  const router = useRouter();
  return (
    <Select
      aria-label="Status"
      className="w-44"
      value={params.status ?? ""}
      onChange={(e) =>
        router.replace(messageListHref(messageListParamsSchema.parse({ status: e.target.value })), {
          scroll: false,
        })
      }
    >
      <option value="">All statuses</option>
      {QUEUE_STATUSES.map((status) => (
        <option key={status} value={status}>
          {status.charAt(0).toUpperCase() + status.slice(1)}
        </option>
      ))}
    </Select>
  );
}

export function MessageResults({ list, params }: { list: MessageList; params: MessageListParams }) {
  const [reviewing, setReviewing] = useState<MessageItem | null>(null);
  const columns: DataTableColumn<MessageItem>[] = [
    {
      id: "created",
      header: "Queued",
      cell: (row) => <span className="whitespace-nowrap">{formatDateTime(row.created_at)}</span>,
    },
    {
      id: "message",
      header: "Message",
      cell: (row) => (
        <div className="max-w-80 min-w-40">
          <p className="text-xs text-muted">
            {row.message_type === "private_reply" ? "Private reply" : "Public reply"}
          </p>
          <p className="line-clamp-2 break-words">{messageText(row)}</p>
        </div>
      ),
    },
    {
      id: "automation",
      header: "Automation",
      cell: (row) =>
        row.automation ? (
          <Link href={routes.admin.automation(row.automation.id)} className="underline">
            {row.automation.name}
          </Link>
        ) : (
          <span className="text-muted">Deleted</span>
        ),
    },
    {
      id: "status",
      header: "Status",
      cell: (row) => (
        <div className="flex max-w-64 flex-col items-start gap-1">
          <StatusBadge
            status={row.status}
            label={row.review_outcome === "confirmed_sent" ? "Confirmed by you" : undefined}
          />
          {row.last_error ? <span className="text-xs text-muted">{row.last_error}</span> : null}
          {row.status === "pending" && row.attempts > 0 ? (
            <span className="text-xs text-muted">
              Attempt {row.attempts + 1} of {row.max_attempts},{" "}
              {formatDateTime(row.next_attempt_at)}
            </span>
          ) : null}
        </div>
      ),
    },
    {
      id: "actions",
      header: <span className="sr-only">Actions</span>,
      align: "right",
      cell: (row) =>
        row.status === "uncertain" ? (
          <Button variant="secondary" size="sm" onClick={() => setReviewing(row)}>
            Review
          </Button>
        ) : null,
    },
  ];

  return (
    <>
      <DataTable
        caption="Messages"
        columns={columns}
        rows={list.rows}
        getRowId={(row) => row.id}
        empty={{
          icon: MessageSquare,
          title: params.status ? "No matching messages" : "No messages yet",
          description: params.status
            ? "Try another filter."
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
      {reviewing ? <ReviewDialog message={reviewing} onClose={() => setReviewing(null)} /> : null}
    </>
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
      description="Meta didn't give a clear answer, so only you can tell."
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
