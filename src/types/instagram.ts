/**
 * Types for payloads received from Meta's Instagram webhooks.
 *
 * Only the outer envelope is typed here. Field-specific payloads (comments,
 * messages, mentions, ...) will be added when each module is built, following
 * Meta's official webhook reference. Unknown shapes are kept as `unknown` so
 * they must be validated before use.
 */
export type InstagramWebhookChange = {
  field: string;
  value: unknown;
};

export type InstagramWebhookEntry = {
  id: string;
  time: number;
  changes?: InstagramWebhookChange[];
  messaging?: unknown[];
};

export type InstagramWebhookPayload = {
  object: "instagram" | (string & {});
  entry: InstagramWebhookEntry[];
};
