import type { ReactNode } from "react";

import { PageSection } from "@/components/layout/page-container";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { INSTAGRAM_PERMISSIONS } from "@/lib/constants/domain";
import {
  CONNECTION_STATES,
  EXPIRY_WARNING_DAYS,
  daysUntilExpiry,
  missingPermissions,
  type InstagramConnectionState,
} from "@/lib/instagram/connection-state";
import { formatDateTime } from "@/lib/utils/format";
import type { InstagramAccount } from "@/types/domain";

import { InstagramAvatar } from "./instagram-avatar";
import {
  CheckConnectionButton,
  ConnectButton,
  DisconnectButton,
  StepButton,
} from "./workflow-buttons";

const ACCOUNT_TYPES: Record<string, string> = { BUSINESS: "Business", MEDIA_CREATOR: "Creator" };

function Detail({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-4">
      <dt className="w-40 shrink-0 text-muted">{term}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** Account, permissions, token dates and health, as Meta last reported them. */
export function ConnectionSection({
  state,
  usable,
  account,
}: {
  state: InstagramConnectionState;
  usable: boolean;
  account: InstagramAccount | null;
}) {
  if (!account) {
    return (
      <PageSection
        title="Account"
        description="You log in on instagram.com with a business or creator account. DealKhoj never sees your password."
      >
        <ConnectButton label="Connect Instagram" />
      </PageSection>
    );
  }

  const { tone, hint } = CONNECTION_STATES[state];
  const missing = missingPermissions(account);
  const days = daysUntilExpiry(account.token_expires_at);
  const reason = account.health_error ?? account.permission_error;

  return (
    <PageSection title="Account" contentClassName="flex flex-col gap-5">
      <div className="flex items-center gap-3">
        <InstagramAvatar url={account.profile_picture_url} username={account.username} />
        <div className="min-w-0">
          <p className="truncate font-medium">@{account.username}</p>
          {account.display_name ? (
            <p className="truncate text-sm text-muted">{account.display_name}</p>
          ) : null}
        </div>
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

      <dl className="flex flex-col gap-2 text-sm">
        <Detail term="Account type">
          {ACCOUNT_TYPES[account.account_type ?? ""] ?? "Not reported"}
        </Detail>
        <Detail term="Account ID">
          <span className="font-mono">{account.ig_user_id}</span>
        </Detail>
        <Detail term="Permissions">
          <ul className="flex flex-wrap gap-1">
            {INSTAGRAM_PERMISSIONS.map((permission) => (
              <li key={permission}>
                <Badge tone={missing.includes(permission) ? "danger" : "success"}>
                  {permission} · {missing.includes(permission) ? "missing" : "granted"}
                </Badge>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-muted">As granted at login.</p>
        </Detail>
        <Detail term="Connected">{formatDateTime(account.connected_at)}</Detail>
        <Detail term="Last checked">
          {account.last_checked_at ? formatDateTime(account.last_checked_at) : "Never"}
        </Detail>
        <Detail term="Token expires">
          {account.token_expires_at ? formatDateTime(account.token_expires_at) : "Unknown"}
        </Detail>
        {account.token_refreshed_at ? (
          <Detail term="Token issued">{formatDateTime(account.token_refreshed_at)}</Detail>
        ) : null}
      </dl>

      <div className="flex flex-wrap items-start gap-2">
        <CheckConnectionButton />
        {usable ? <StepButton step="refresh" label="Extend token" /> : null}
        <ConnectButton label="Reconnect" />
        <DisconnectButton username={account.username} />
      </div>
    </PageSection>
  );
}
