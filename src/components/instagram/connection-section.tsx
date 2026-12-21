import Link from "next/link";
import type { ReactNode } from "react";

import { PageSection } from "@/components/layout/page-container";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { INSTAGRAM_PERMISSIONS } from "@/lib/constants/domain";
import { routes } from "@/lib/constants/routes";
import {
  CONNECTION_STATES,
  EXPIRY_WARNING_DAYS,
  daysUntilExpiry,
  missingPermissions,
  type InstagramConnectionState,
} from "@/lib/instagram/connection-state";
import { formatDateTime } from "@/lib/utils/format";
import type { InstagramDiagnostics } from "@/services/instagram.service";
import type { InstagramAccount } from "@/types/domain";

import { InstagramAvatar } from "./instagram-avatar";
import {
  CheckConnectionButton,
  ConnectButton,
  DisconnectButton,
} from "./workflow-buttons";

const ACCOUNT_TYPES: Record<string, string> = { BUSINESS: "Business", MEDIA_CREATOR: "Creator" };

function Detail({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-4">
      <dt className="w-44 shrink-0 text-muted">{term}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** Account, permissions, token dates, sync, webhook and error diagnostics. */
export function ConnectionSection({
  state,
  usable,
  account,
  diagnostics,
}: {
  state: InstagramConnectionState;
  usable: boolean;
  account: InstagramAccount | null;
  diagnostics?: InstagramDiagnostics | null;
}) {
  if (!account) {
    return (
      <PageSection
        title="Account"
        description="Connects your Instagram Professional account using the server-side Meta Unified Login System User token stored in Supabase Vault."
      >
        <ConnectButton label="Connect Instagram" />
      </PageSection>
    );
  }

  const { label: stateLabel, tone, hint } = CONNECTION_STATES[state];
  const missing = missingPermissions(account);
  const days = daysUntilExpiry(account.token_expires_at);
  const reason = account.health_error ?? account.permission_error;
  const sync = diagnostics?.mediaSync;
  const webhook = diagnostics?.lastWebhook;
  const lastApiError = diagnostics?.lastApiError;

  return (
    <PageSection title="Account" contentClassName="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <InstagramAvatar url={account.profile_picture_url} username={account.username} />
          <div className="min-w-0">
            <p className="truncate font-medium">@{account.username}</p>
            {account.display_name ? (
              <p className="truncate text-sm text-muted">{account.display_name}</p>
            ) : null}
          </div>
        </div>
        <Badge tone={tone}>{stateLabel}</Badge>
      </div>

      {state !== "connected" ? (
        <Alert tone={tone === "danger" ? "danger" : "warning"} title={hint}>
          {reason}
        </Alert>
      ) : days !== null && days <= EXPIRY_WARNING_DAYS ? (
        <Alert
          tone="warning"
          title={days === 0 ? "The token expires today" : `The token expires in ${days} days`}
        >
          The daily job should have extended it by now. Check that it&apos;s running, or extend the
          token here.
        </Alert>
      ) : null}

      <dl className="flex flex-col gap-2.5 text-sm">
        <Detail term="Connection status">
          <span>{stateLabel}</span> — <span className="text-muted">{hint}</span>
        </Detail>
        <Detail term="Account type">
          {account.account_type ? (ACCOUNT_TYPES[account.account_type] ?? account.account_type) : "Professional (Unified Login)"}
        </Detail>
        <Detail term="Account ID">
          <span className="font-mono">{account.ig_user_id}</span>
        </Detail>
        <Detail term="Granted permissions">
          <ul className="flex flex-wrap gap-1">
            {INSTAGRAM_PERMISSIONS.map((permission) => (
              <li key={permission}>
                <Badge tone={missing.includes(permission) ? "danger" : "success"}>
                  {permission} · {missing.includes(permission) ? "missing" : "granted"}
                </Badge>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-muted">Verified via Graph API /debug_token.</p>
        </Detail>
        <Detail term="Token validity">
          {account.token_expires_at ? (
            <>
              Expires {formatDateTime(account.token_expires_at)}
              {days !== null ? ` (${days} day${days === 1 ? "" : "s"} left)` : ""}
            </>
          ) : (
            "System User token (non-expiring unless revoked)"
          )}
        </Detail>
        {account.token_refreshed_at ? (
          <Detail term="Token last refreshed">{formatDateTime(account.token_refreshed_at)}</Detail>
        ) : null}
        <Detail term="Last account check">
          {account.last_checked_at ? formatDateTime(account.last_checked_at) : "Never"}
        </Detail>
        <Detail term="Last media sync">
          {sync ? (
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={sync.status} />
              <span>
                {sync.lastCompletedAt
                  ? formatDateTime(sync.lastCompletedAt)
                  : sync.finishedAt
                    ? formatDateTime(sync.finishedAt)
                    : `Started ${formatDateTime(sync.startedAt)}`}
              </span>
              <span className="text-muted">({sync.fetchedCount} posts)</span>
              <Link href={routes.admin.reels} className="text-brand underline">
                Open Reels
              </Link>
            </div>
          ) : (
            <span className="text-muted">Never synced</span>
          )}
        </Detail>
        <Detail term="Last successful webhook">
          {webhook ? (
            <span>
              {formatDateTime(webhook.receivedAt)} · {webhook.field ?? "event"}
              {webhook.signedWith ? ` (signed with ${webhook.signedWith})` : ""}
            </span>
          ) : (
            <span className="text-muted">
              {account.webhook_subscribed_at
                ? "Subscribed, awaiting first verified delivery"
                : "Not subscribed / none received"}
            </span>
          )}
        </Detail>
        <Detail term="Last API error">
          {lastApiError ? (
            <span className="text-danger">
              [{lastApiError.source}] {lastApiError.message}
              {lastApiError.occurredAt ? ` (${formatDateTime(lastApiError.occurredAt)})` : ""}
            </span>
          ) : (
            <span className="text-muted">None recorded</span>
          )}
        </Detail>
      </dl>

      <div className="flex flex-wrap items-start gap-2 border-t pt-4">
        <CheckConnectionButton />
        {usable ? (
          <Link href={routes.admin.reels} className={buttonVariants({ variant: "secondary", size: "sm" })}>
            Sync reels
          </Link>
        ) : null}
        <ConnectButton label="Reconnect" />
        <DisconnectButton username={account.username} />
      </div>
    </PageSection>
  );
}
