import Link from "next/link";
import type { Metadata } from "next";
import type { ReactNode } from "react";

import { ConnectionSection } from "@/components/instagram/connection-section";
import {
  RefreshButton,
  StepButton,
  TestReplyButton,
} from "@/components/instagram/workflow-buttons";
import { PageContainer, PageSection } from "@/components/layout/page-container";
import { Alert, type AlertTone } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import { requireAdmin } from "@/lib/auth/dal";
import { routes } from "@/lib/constants/routes";
import { getPublicEnv } from "@/lib/env/client";
import { CONNECTION_STATES } from "@/lib/instagram/connection-state";
import { formatDateTime } from "@/lib/utils/format";
import { getAutomationScope } from "@/services/instagram-media.service";
import {
  getInstagramConnection,
  getInstagramDiagnostics,
  getInstagramWorkflow,
} from "@/services/instagram.service";

export const metadata: Metadata = { title: "Instagram" };
export const instant = false;

const RESULTS: Record<string, { tone: AlertTone; title: string; text?: string }> = {
  connected: { tone: "success", title: "Instagram account connected" },
  denied: { tone: "warning", title: "The login was cancelled on Instagram" },
  invalid_state: {
    tone: "danger",
    title: "This login link was already used or has expired",
    text: "Start again with the Connect button.",
  },
  missing_permissions: {
    tone: "danger",
    title: "Instagram didn't grant every permission",
    text: "Connect again and leave all permissions switched on.",
  },
  wrong_account: {
    tone: "danger",
    title: "You logged in with a different Instagram account",
    text: "Nothing was changed. To switch accounts, disconnect the current one first.",
  },
  not_professional: {
    tone: "danger",
    title: "This isn't a professional account",
    text: "Switch it to a business or creator account in the Instagram app, then connect again.",
  },
  meta_error: {
    tone: "danger",
    title: "Meta refused the login",
    text: "The instagram-callback function's logs have Meta's message.",
  },
  error: {
    tone: "danger",
    title: "The login couldn't be completed",
    text: "Check the instagram-callback function's logs.",
  },
};

function Step({
  number,
  title,
  done,
  children,
}: {
  number: number;
  title: string;
  done: boolean;
  children: ReactNode;
}) {
  return (
    <li className="flex flex-col gap-2 py-4 first:pt-0 last:pb-0">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium">
          {number}. {title}
        </h3>
        <Badge tone={done ? "success" : "neutral"}>{done ? "Done" : "Not done"}</Badge>
      </div>
      <div className="flex flex-col items-start gap-2 text-sm text-muted">{children}</div>
    </li>
  );
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export default async function InstagramPage({ searchParams }: PageProps<"/admin/instagram">) {
  await requireAdmin();
  const params = await searchParams;
  const resultKey = first(params.result) ?? "";
  const result = Object.hasOwn(RESULTS, resultKey) ? RESULTS[resultKey] : undefined;
  const code = first(params.code);
  const { state, usable, account } = await getInstagramConnection();
  const [workflow, diagnostics, { switchedOn }] = await Promise.all([
    account ? getInstagramWorkflow(account.id) : null,
    account ? getInstagramDiagnostics(account.id) : null,
    getAutomationScope(),
  ]);
  const status = CONNECTION_STATES[state];
  const realComment = workflow?.comments.some((c) =>
    ["received", "queued", "processed"].includes(c.status),
  );
  const functionsUrl = `${getPublicEnv().NEXT_PUBLIC_SUPABASE_URL.replace(/\/+$/, "")}/functions/v1`;

  return (
    <PageContainer
      title="Instagram"
      description="Connection through Meta's official Instagram API with Unified Login."
      actions={<Badge tone={status.tone}>{status.label}</Badge>}
      width="narrow"
    >
      {result ? (
        <Alert tone={result.tone} title={result.title}>
          {result.text}
          {code && /^\d{1,9}$/.test(code) ? ` Meta error code ${code}.` : null}
        </Alert>
      ) : null}
      <ConnectionSection
        state={state}
        account={account}
        usable={usable}
        diagnostics={diagnostics}
      />

      {workflow?.sentReply ? null : (
        <Alert tone="warning" title="Meta may block comment webhooks until App Review">
          Meta&apos;s Unified Login documentation requires Advanced Access for{" "}
          <code>instagram_manage_comments</code> and a Live app before sending live public comment
          events from non-tester accounts.
        </Alert>
      )}

      <PageSection
        title="Test workflow"
        description="Connecting and checking the account are steps 1 and 2. Every result comes from Meta."
      >
        <ol className="divide-y">
          <Step number={3} title="Fetch a published reel" done={Boolean(workflow?.reel)}>
            {workflow?.reel?.permalink ? (
              <a
                href={workflow.reel.permalink}
                target="_blank"
                rel="noopener noreferrer"
                className="max-w-full truncate text-foreground underline"
              >
                {workflow.reel.caption || workflow.reel.permalink}
              </a>
            ) : (
              <p>Looks for the newest reel with comments switched on.</p>
            )}
            <StepButton step="reel" label="Fetch reel" disabled={!usable} />
          </Step>

          <Step
            number={4}
            title="Subscribe the account to events"
            done={Boolean(account?.webhook_subscribed_at)}
          >
            {account?.webhook_subscribed_at ? (
              <p>
                Meta confirmed {account.webhook_fields.join(", ")} on{" "}
                {formatDateTime(account.webhook_subscribed_at)}.
              </p>
            ) : (
              <p>Verifying the webhook in Meta&apos;s dashboard doesn&apos;t do this.</p>
            )}
            <StepButton step="subscribe" label="Subscribe" disabled={!usable} />
          </Step>

          <Step number={5} title="Receive a real comment" done={Boolean(realComment)}>
            <p>Comment on the reel from a different Instagram account, then check again.</p>
            {workflow?.comments.length ? (
              <ul className="flex w-full flex-col gap-3">
                {workflow.comments.map((comment) => (
                  <li
                    key={comment.id}
                    className="flex flex-col items-start gap-2 rounded-lg border p-3"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-foreground">
                        {comment.username ? `@${comment.username}` : "Unknown account"}
                      </span>
                      <StatusBadge status={comment.status} />
                      <span className="text-xs">{formatDateTime(comment.receivedAt)}</span>
                    </div>
                    {comment.text ? <p className="break-words">{comment.text}</p> : null}
                    {comment.note ? <p className="text-xs">{comment.note}</p> : null}
                    {comment.signedWith ? (
                      <p className="text-xs">
                        {comment.signedWith === "comment_polling"
                          ? "Found by checking the post's comments (no webhook)"
                          : `Signature matched ${comment.signedWith}`}
                      </p>
                    ) : null}
                    {usable && comment.status === "received" ? (
                      <TestReplyButton eventId={comment.id} username={comment.username} />
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            <RefreshButton label="Check for comments" />
          </Step>

          <Step number={6} title="Send one private reply" done={Boolean(workflow?.sentReply)}>
            {workflow?.sentReply ? (
              <p>
                Meta accepted message{" "}
                <code className="break-all">{workflow.sentReply.message_id}</code> on{" "}
                {formatDateTime(workflow.sentReply.updated_at)}.
              </p>
            ) : (
              <p>Use “Send test reply” on a received comment. The text is fixed and has no link.</p>
            )}
            {workflow?.lastReply?.error_message ? (
              <Alert tone="danger" title={workflow.lastReply.error_message} />
            ) : null}
          </Step>
        </ol>
      </PageSection>

      <PageSection
        title="Automation logs"
        description="Latest outbound replies queued or sent for the connected account."
        actions={
          <div className="flex gap-3 text-sm">
            <Link href={routes.admin.webhookEvents} className="text-brand underline">
              Webhook events
            </Link>
            <Link href={routes.admin.messages} className="text-brand underline">
              All messages
            </Link>
          </div>
        }
      >
        {diagnostics?.recentLogs.length ? (
          <ul className="divide-y text-sm">
            {diagnostics.recentLogs.map((log) => (
              <li key={log.id} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                <div className="flex items-center gap-2">
                  <StatusBadge status={log.status} />
                  <span className="font-medium">
                    {log.messageType === "private_reply" ? "Private reply" : "Comment reply"}
                  </span>
                  {log.reasonCode ? <span className="text-xs text-muted">({log.reasonCode})</span> : null}
                </div>
                <div className="text-xs text-muted">
                  {log.lastError ? <span className="mr-2 text-danger">{log.lastError}</span> : null}
                  {formatDateTime(log.createdAt)}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">No automated replies queued or sent yet.</p>
        )}
      </PageSection>

      <PageSection
        title="Addresses for the Meta dashboard"
        description="Enter them in App Dashboard under API setup with Unified Login. See docs/instagram-poc.md and docs/instagram-webhook.md."
      >
        <dl className="flex flex-col gap-3 text-sm">
          {[
            ["Webhook callback URL", `${functionsUrl}/instagram-webhook`],
            ["OAuth redirect URI (if using Unified Login dialog)", `${functionsUrl}/instagram-callback`],
          ].map(([term, url]) => (
            <div key={term}>
              <dt className="text-muted">{term}</dt>
              <dd>
                <code className="rounded bg-surface-muted px-1 py-0.5 break-all">{url}</code>
              </dd>
            </div>
          ))}
        </dl>
      </PageSection>

      {switchedOn ? (
        <Alert tone="success" title="Automated replies are on">
          Comments that match an active automation get one private reply. Webhook events shows the
          outcome of each comment.
        </Alert>
      ) : (
        <Alert tone="info" title="Automated replies are off">
          The database refuses to switch them on until all six steps have worked. Each automation
          also needs an affiliate link approved for Instagram DM. The switch is on the Automations
          page.
        </Alert>
      )}
    </PageContainer>
  );
}
