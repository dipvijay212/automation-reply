import { isAuthApiError, isAuthError, isAuthRetryableFetchError } from "@supabase/supabase-js";

export const AUTH_MESSAGES = {
  invalidCredentials: "Invalid email or password.",
  rateLimited: "Too many attempts. Please wait a few minutes and try again.",
  emailRateLimited: "Too many emails were requested. Please wait before trying again.",
  network: "Can't reach the authentication service. Check your connection and try again.",
  emailNotConfirmed: "This email address has not been confirmed in Supabase yet.",
  samePassword: "Choose a password different from your current one.",
  weakPassword: "That password is too weak. Choose a longer, less common password.",
  sessionExpired: "Your session has expired. Please sign in again.",
  unexpected: "Something went wrong. Please try again.",
} as const;

/**
 * Maps a Supabase Auth error to a safe, user-facing message. Never returns
 * raw server messages, which can leak implementation details.
 */
export function authErrorMessage(
  error: unknown,
  fallback: string = AUTH_MESSAGES.unexpected,
): string {
  if (isAuthRetryableFetchError(error)) return AUTH_MESSAGES.network;
  if (!isAuthError(error)) return fallback;

  switch (error.code) {
    case "invalid_credentials":
      return AUTH_MESSAGES.invalidCredentials;
    case "over_request_rate_limit":
      return AUTH_MESSAGES.rateLimited;
    case "over_email_send_rate_limit":
      return AUTH_MESSAGES.emailRateLimited;
    case "email_not_confirmed":
      return AUTH_MESSAGES.emailNotConfirmed;
    case "same_password":
      return AUTH_MESSAGES.samePassword;
    case "weak_password":
      return AUTH_MESSAGES.weakPassword;
    case "session_expired":
    case "session_not_found":
    case "refresh_token_not_found":
    case "refresh_token_already_used":
      return AUTH_MESSAGES.sessionExpired;
  }
  if (isAuthApiError(error) && error.status === 429) return AUTH_MESSAGES.rateLimited;
  return fallback;
}

/** True when the failure is transient (network / service unavailable). */
export function isTransientAuthError(error: unknown): boolean {
  return isAuthRetryableFetchError(error) || (isAuthApiError(error) && error.status >= 500);
}
