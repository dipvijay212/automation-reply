# From comment to reply

How DealKhoj decides whether a comment gets a private reply, and sends it. Meta's endpoints, limits and error codes were checked against its documentation on 17 December 2026 (Graph API v27.0).

**Status: not yet run against Meta.** It's tested with a fake Meta and a real in-process Postgres.

## Steps

1. The webhook stores the comment, answers Meta, then starts the worker in the background.
2. The worker claims the comment and finds its post, automation and keyword. It checks the product, the link and its approval for Instagram DM. There is no AI in this.
3. It fills in the messages and adds **one** row to `message_queue`, or records the reason for not replying.
4. It asks Meta for the comment. That confirms it still exists and is less than 7 days old.
5. Right before the call, the database checks once more that automations are on, the automation is active, and the product and link are still allowed.
6. `POST graph.instagram.com/<version>/<account ID>/messages` with `recipient.comment_id`.
7. Only after Meta returned a message ID is the optional public reply queued and sent: `POST /<comment ID>/replies`.

Cron checks for due work every minute and calls `send-private-reply`, which runs the same worker. That covers retries and whatever the webhook's run didn't finish. Several workers can run at once.

**`accepted` means that Meta took the message.** It doesn't mean that it was delivered or read. Nothing else is ever sent to that person.

## Set it up

1. Apply the migrations and deploy the functions: `npm run supabase:push`, then `npm run supabase:functions:deploy`.
2. Finish the [test workflow](instagram-poc.md#run-the-test).
3. [Schedule the jobs](instagram-integration.md#schedule-the-jobs).
4. Turn on the [main switch](automations.md#main-switch).

## The queue

`message_queue` is an ordinary PostgreSQL table. There is no Redis and no other queue service.

| Field                                                                | Column                                                                                         |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Job, Instagram account, comment, automation, product, affiliate link | `id`, `instagram_account_id`, `comment_id`, `automation_id`, `product_id`, `affiliate_link_id` |
| Message payload                                                      | `payload` (`text`, and `public_reply_text` for later)                                          |
| Attempts and maximum                                                 | `attempts`, `max_attempts`                                                                     |
| Next attempt, lease expiration, reply deadline                       | `next_attempt_at`, `lease_expires_at`, `expires_at`                                            |
| Last error                                                           | `reason_code`, `last_error`                                                                    |
| Created, completed                                                   | `created_at`, `completed_at`                                                                   |

| Status       | Meaning                                                                      |
| ------------ | ---------------------------------------------------------------------------- |
| `pending`    | Waiting for its next attempt                                                 |
| `processing` | Leased to one worker for 2 minutes                                           |
| `accepted`   | Meta returned an ID, or you confirmed it in a review                         |
| `failed`     | Not sent, and won't be                                                       |
| `expired`    | The reply deadline passed first                                              |
| `cancelled`  | The main switch, automation, product, link or account was switched off first |
| `uncertain`  | It may have been sent. Waits for your review                                 |

When an automation, product or link becomes inactive, its waiting jobs are cancelled in the same transaction. A job that a worker already holds is checked again right before the call. A call that has started can't be taken back.

### Review uncertain messages

`/admin/messages` shows them with a **Review** button. Look in the Instagram inbox first, then choose:

- **It's there:** becomes `accepted`, shown as "Confirmed by you". No public reply follows.
- **Not there, leave it:** becomes `failed`.
- **Not there, send again:** one more attempt, if the deadline and all other checks still allow it.

## No duplicates

- Repeated deliveries share one `webhook_events` row (`dedupe_key`).
- Each comment and each job is leased to one worker (`for update skip locked`). A worker whose lease ran out can't send or record anything for it.
- A unique index on `message_queue` allows one private and one public reply per comment, whatever the caller does.
- A comment that got a test reply is never answered again.
- **An unclear outcome is never retried.** After a timeout, a 5xx answer or a worker that died during the call, the message may have been sent. It becomes `uncertain`, and no public reply follows.

## Reasons

Shown on `/admin/webhook-events`, and stored in `webhook_events.reason_code`.

| Code                                                       | Meaning                                                              |
| ---------------------------------------------------------- | -------------------------------------------------------------------- |
| `reply_queued`, `reply_sent`, `test_reply_sent`            | Waiting, or accepted by Meta                                         |
| `automations_off`                                          | The main switch was off                                              |
| `unknown_reel`                                             | The post isn't saved. Sync the reels                                 |
| `no_automation`, `automation_inactive`                     | None for this post, or it's paused                                   |
| `no_keyword_match`                                         | No trigger keyword in the comment                                    |
| `own_comment`, `wrong_account`, `invalid_event`, `deleted` | Nothing to answer                                                    |
| `already_replied`                                          | One private reply per comment                                        |
| `reply_window_expired`                                     | The comment is more than 7 days old                                  |
| `product_missing`, `product_inactive`                      | No product, or it's inactive or archived                             |
| `link_missing`, `link_inactive`, `dm_not_approved`         | No usable link, or it isn't approved for Instagram DM                |
| `template_invalid`                                         | A variable has no value, or the message is longer than 1000 bytes    |
| `invalid_connection`, `token_invalid`                      | Connect the account again                                            |
| `permission_denied`                                        | Check the permissions, app role and App Review                       |
| `comment_not_found`, `comment_not_eligible`                | Deleted, or Meta doesn't allow a private reply to it                 |
| `recipient_unavailable`                                    | The person can't receive messages from you                           |
| `handled_by_other_app`                                     | Another app controls the conversation                                |
| `unsupported_message`, `invalid_request`                   | Meta refused the content or the request                              |
| `rate_limited`, `blocked_by_meta`                          | Still refused after the last try                                     |
| `meta_unreachable`, `meta_server_error`                    | Meta didn't answer before anything was sent, also after the last try |
| `no_clear_answer`                                          | It may have been sent. Waits for your review                         |
| `confirmed_sent`, `not_sent`                               | What you found in the review                                         |
| `disconnected`                                             | Instagram was disconnected first                                     |
| `refused_by_meta`, `too_many_attempts`                     | Any other refusal, or the last attempt was used up                   |

## Retries and rate limits

Only errors that prove nothing was sent are retried: rate limits, temporary blocks, and outages **before** the send call. The wait is about 1, 4, then 16 minutes, at most an hour. Up to half of it is random, so jobs don't all come back together. It's never shorter than Meta asked for, and never goes past the deadline.

Meta gives the wait as `estimated_time_to_regain_access` in its [usage header](https://developers.facebook.com/docs/graph-api/overview/rate-limiting). A standard `Retry-After` header is also respected, although Meta doesn't document sending one.

These are rows in the `settings` table:

| Setting                             | Default | Source                                                                                                                                       |
| ----------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `messages.private_replies_per_hour` | 700     | Meta allows [750 an hour](https://developers.facebook.com/docs/instagram-platform/overview) per account for posts and reels. 700 leaves room |
| `messages.usage_pause_percent`      | 90      | Our own margin: sending pauses for 5 minutes when Meta's usage header reaches it                                                             |
| `messages.max_attempts`             | 3       | Our own choice, from 1 to 10                                                                                                                 |

For example: `update public.settings set value = '500' where key = 'messages.private_replies_per_hour';`

Meta documents **no figure for public comment replies**, so there is none here. They're only held back by what Meta reports. The [formula for other calls](https://developers.facebook.com/docs/graph-api/overview/rate-limiting) depends on the account's impressions, which the app doesn't know.

If the connection is broken when a comment arrives or its reply is due, that comment isn't answered later.

## What is recorded

- `message_queue`: the job, its status and Meta's message ID. Deleted after `messages.retention_days` (90), except jobs that wait for review.
- `message_logs`: one row per attempt. `details` has the request and response metadata: HTTP status, Meta's codes and trace ID, size and duration. Never the token.
- `edge_function_calls`: calls per day, function and caller. The total for the month is on System Health.
- Function logs: one JSON line per step with IDs and reason codes, without usernames or text. Search for `"event":"message_failed"`, for example.

## Not documented by Meta

- Whether a private reply works for a comment that is itself a reply. The worker tries, and records Meta's answer.
- The length limit of public replies, and a code for "this comment already has a private reply".
