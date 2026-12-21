import { INSTAGRAM_PERMISSIONS } from "@/lib/constants/domain";
import type { InstagramAccount } from "@/types/domain";

/** The daily job checks the account, so an older check means it isn't running. */
const CHECK_STALE_AFTER_MS = 48 * 60 * 60 * 1000;
export const EXPIRY_WARNING_DAYS = 14;

export type InstagramConnectionState =
  | "disconnected"
  | "connected"
  | "unverified"
  | "permission_problem"
  | "missing_permissions"
  | "revoked"
  | "expired";

type Account = Pick<
  InstagramAccount,
  | "health"
  | "is_active"
  | "last_checked_at"
  | "permission_error"
  | "permissions"
  | "token_expires_at"
>;

/** Derived from what Meta last answered. "connected" is never assumed. */
export function connectionState(account: Account | null, now = new Date()) {
  const state = resolve(account, now);
  return {
    state,
    /** Calls to Meta can work. The others need a new login first. */
    usable: state === "connected" || state === "unverified" || state === "permission_problem",
  };
}

function resolve(account: Account | null, now: Date): InstagramConnectionState {
  if (!account?.is_active) return "disconnected";
  // System User tokens have null token_expires_at and do not expire on a schedule.
  if (account.token_expires_at && new Date(account.token_expires_at) <= now) return "expired";
  if (account.health === "token_invalid") return "revoked";
  if (missingPermissions(account).length > 0) return "missing_permissions";
  if (account.health === "permission_denied" || account.permission_error) {
    return "permission_problem";
  }
  const checked = account.last_checked_at ? new Date(account.last_checked_at).getTime() : 0;
  if (account.health !== "ok" || now.getTime() - checked > CHECK_STALE_AFTER_MS) {
    return "unverified";
  }
  return "connected";
}

export const missingPermissions = (account: Pick<Account, "permissions"> | null) =>
  INSTAGRAM_PERMISSIONS.filter((permission) => !account?.permissions.includes(permission));

export function daysUntilExpiry(expiresAt: string | null, now = new Date()): number | null {
  if (!expiresAt) return null;
  return Math.floor((new Date(expiresAt).getTime() - now.getTime()) / (24 * 60 * 60 * 1000));
}

export const CONNECTION_STATES: Record<
  InstagramConnectionState,
  { label: string; tone: "neutral" | "success" | "warning" | "danger"; hint: string }
> = {
  disconnected: {
    label: "Disconnected",
    tone: "neutral",
    hint: "No Instagram account is connected.",
  },
  connected: {
    label: "Connected",
    tone: "success",
    hint: "Meta confirmed this account at the last check.",
  },
  unverified: {
    label: "Not verified",
    tone: "warning",
    hint: "The last check is more than 2 days old, or Meta gave no clear answer. Check again.",
  },
  permission_problem: {
    label: "Permission refused",
    tone: "warning",
    hint: "Meta refused an action for lack of permission or access level.",
  },
  missing_permissions: {
    label: "Permissions missing",
    tone: "danger",
    hint: "Not every permission was granted. Reconnect and leave all of them on.",
  },
  revoked: {
    label: "Access lost",
    tone: "danger",
    hint: "Instagram no longer accepts the connection. Access may have been removed. Reconnect.",
  },
  expired: {
    label: "Expired",
    tone: "danger",
    hint: "The access token has expired. Reconnect with a valid token.",
  },
};
