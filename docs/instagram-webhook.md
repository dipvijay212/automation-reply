# Instagram webhook

How DealKhoj receives comments and messages from Meta. Checked against Meta's documentation on 17 December 2026 (Graph API v27.0).

**Status: not yet run against Meta.** The receiver is tested with signed requests in the shapes Meta documents.

## Set it up in the Meta dashboard

Do this after deploying the functions and setting their secrets ([instagram-poc.md](instagram-poc.md), steps 2 and 3). Meta doesn't document the exact button names for Instagram Login, so they may differ a little.

**Both parts are needed.** Part 1 tells Meta where to send events. Part 2 subscribes your account. Without part 2, verification succeeds but no events should be expected.

### Part 1: the app's webhook

1. Open your app at <https://developers.facebook.com/apps>, then **Instagram > API setup with Instagram login**, and find the webhook section.
2. Enter the **callback URL**. It's also shown on `/admin/instagram`:

   ```text
   https://<project-ref>.supabase.co/functions/v1/instagram-webhook
   ```

3. Enter the **verify token**: the same value as the secret `META_WEBHOOK_VERIFY_TOKEN`. Create one with `openssl rand -hex 32`.
4. Click **Verify and save**. Meta calls the address once and expects its challenge back.
5. Select the fields **comments** and **messages**. Every connected account receives all fields selected here.
6. Click **Test** next to a field. A sample appears under **Webhook Events** as **Ignored**, because it's for a made-up account. Connect an account first: without one, nothing is stored.

### Part 2: the account

On `/admin/instagram`, connect the account and click **Subscribe**. This calls `POST https://graph.instagram.com/v27.0/<account ID>/subscribed_apps?subscribed_fields=comments,messages`. The page shows it as done only after Meta answers `success: true`. Reconnecting needs a new subscription.

### What else Meta requires

- The account is professional and **public**. Private accounts get no comment events.
- The app is published (**Live**).
- **Advanced Access** for `comments` and `live_comments`, which needs App Review and Business Verification. Meta's pages disagree on whether your own account is exempt. See [Likely blockers](instagram-poc.md#likely-blockers).
- The permissions `instagram_business_basic`, `instagram_business_manage_comments` and `instagram_business_manage_messages`.

## Fields

| Field                 | Subscribed | Stored                                                                     |
| --------------------- | ---------- | -------------------------------------------------------------------------- |
| `comments`            | yes        | Comment ID, text, username and ID, post, parent comment                    |
| `messages`            | yes        | Message ID, text, sender ID, quick reply, attachment types (not addresses) |
| `live_comments`       | no         | Like comments. Never queued                                                |
| `messaging_postbacks` | no         | Button title and payload, sender ID. Never queued                          |

Anything else is acknowledged and not stored. To receive another field, add it to `WEBHOOK_FIELDS` in `connect.ts`, select it in the dashboard and subscribe again.

## What happens to a delivery

1. The signature in `X-Hub-Signature-256` is checked over the raw body, in constant time. Wrong ones get `401`.
2. The body is parsed. Anything that isn't a webhook delivery gets `400`. Broken events are skipped, and the good ones beside them are kept.
3. Each event is compared with the connected account. Events for other accounts and the account's own messages are stored as **ignored**, without their content.
4. All events are stored and queued in **one database transaction**. Only then does Meta get `200`. If storing fails, it gets `500` and delivers again: Meta retries for up to 36 hours.

Meta gets its answer before any reply is worked on. The worker then starts in the background. After a disconnect, events are acknowledged and not stored.

**Why two app secrets?** Meta only says "your app's App Secret", and Instagram Login has a second one. The receiver accepts either and records which matched (`signed_with`). Once you've seen real events, you can remove the other from `webhookSecrets` in `serve.ts`.

**Why `verify_jwt` is off:** Meta can't send a Supabase JWT. This is the only function open for that reason. `instagram-callback`, `refresh-instagram-token` and `health` also skip it and check an OAuth state or cron secret instead. A test fails if another function is added to that list.

## Statuses

| Status      | Meaning                                                                                  |
| ----------- | ---------------------------------------------------------------------------------------- |
| `received`  | Stored only: a message, a live comment, or a comment while automations were off          |
| `queued`    | A comment waiting for the worker                                                         |
| `processed` | A private reply is waiting or was accepted by Meta. `reason_code` says which             |
| `ignored`   | No reply, for the reason in `reason_code` and `last_error`                               |
| `failed`    | The reply wasn't sent, its outcome is unclear, or handling failed after up to 5 attempts |

While `automations.enabled` is on, **every** comment on the account is queued, and the worker records why one gets no reply. All reasons are listed in [instagram-sending.md](instagram-sending.md#reasons). Keywords in direct messages aren't handled.

- **Repeats:** Meta may deliver an event more than once. Repeats are counted in `delivery_count`, not stored again.
- **Deleted messages:** when someone unsends a message, its stored text is erased and any waiting work is cancelled.
- **Switching automations off** cancels queued events and unsent replies, so an old backlog is never answered later.

## Delete old events

Events contain customer data. Those older than the setting `webhooks.retention_days` (30) are deleted every day, once the [jobs are scheduled](instagram-integration.md#schedule-the-jobs).

## No events arriving?

1. **Test** in the dashboard shows nothing under Webhook Events: check the callback URL, the secrets and the function's logs. `401` in the logs means that neither app secret matches.
2. The sample arrives but real comments don't: check part 2, that the account is public, that the app is Live, and Advanced Access.
