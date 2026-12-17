# Supabase free tier: limits and reliability

Checked against Supabase's pages on 17 December 2026. Limits change, so check the [pricing page](https://supabase.com/pricing) before relying on them.

**The free tier has no uptime guarantee.** [Uptime SLAs](https://supabase.com/sla) exist only on the Enterprise plan, so the Pro plan has none either. Comments can be answered late or, rarely, not at all. Don't promise anyone an instant reply.

## Pausing

Supabase [pauses free projects](https://supabase.com/docs/guides/platform/free-project-pausing) that show low activity over 7 days. It sends a warning email about a week before.

While the project is paused, **everything stops**: the shop, the admin, the webhook, Cron and the token refresh.

- **Comments:** Meta repeats failed webhook deliveries for up to 36 hours. Later ones are lost.
- **Waiting replies:** they continue after restoring, if Meta's 7-day deadline hasn't passed. Otherwise they become `expired`.
- **Token:** it keeps ageing. If 60 days pass without a refresh, you have to connect Instagram again.

Supabase says that a few user requests to the database each day are enough to prevent it. It doesn't say whether Cron jobs count as activity, so **don't rely on the jobs to keep the project awake**. Real visits to the shop or admin do count. Paid projects aren't paused.

To recover, restore the project in the dashboard (possible for up to 1 year), then open System Health and check the Instagram connection.

## Limits that matter here

| Limit                                                                     | Free plan             | What it means for DealKhoj                                    |
| ------------------------------------------------------------------------- | --------------------- | ------------------------------------------------------------- |
| [Edge Function calls](https://supabase.com/docs/guides/functions/pricing) | 500,000 a month       | Every webhook delivery is one call. Failed calls count too    |
| [Function run time](https://supabase.com/docs/guides/functions/limits)    | 150 s, and 2 s of CPU | The worker stops after 50 s and continues in the next run     |
| Database size                                                             | 500 MB                | Old events, messages and Cron history are deleted daily       |
| Egress                                                                    | 5 GB a month          | Mostly product images                                         |
| API and database logs                                                     | 1 day                 | Look at errors the same day. `message_logs` keeps the history |
| Automatic backups                                                         | none                  | Export the database yourself from time to time                |
| Active projects                                                           | 2                     |                                                               |

Above the call limit, Supabase notifies you and starts a grace period under its Fair Use Policy.

## How calls are kept low

A job that calls a function every minute would use about 43,000 calls a month, even with nothing to do. Instead, Cron runs a small check **inside the database** and calls the function only when a comment or message is due and may be sent. An idle month costs about 30 calls, for the daily token check.

When a comment arrives, the webhook's own call also does the work, so no second call is needed. Cron waits 20 seconds before it steps in.

**System Health** shows this month's calls, how many were scheduled and how many failed. It warns at 80% of the setting `platform.edge_invocations_per_month`; change that when you change the plan. The functions count themselves, so calls that Supabase rejected before they started are missing, and so is `health`. The Supabase dashboard has the exact number.

## When Cron doesn't run

New comments are still answered, because the webhook starts the worker itself. Retries, stuck jobs, the token refresh and the cleanup wait. System Health reports a problem once work has been due for more than 10 minutes.
