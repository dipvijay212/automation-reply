# Instagram account integration

How DealKhoj connects to Instagram, keeps the connection alive and removes it. For the Meta dashboard steps, App Review and the comment and reply test, see [instagram-poc.md](instagram-poc.md).

**Status: not yet run against Meta.** It's tested with fake Meta responses and a stand-in for Supabase Vault.

## Edge Functions

| Function                   | Who can call it        | What it does                                                            |
| -------------------------- | ---------------------- | ----------------------------------------------------------------------- |
| `instagram-connect`        | Admin                  | Starts the login. Also runs the test steps "Fetch reel" and "Subscribe" |
| `instagram-callback`       | Instagram's redirect   | Finishes the login and stores the account and token                     |
| `instagram-account-status` | Admin                  | Asks Meta for the account and records the result                        |
| `refresh-instagram-token`  | Supabase Cron or admin | Extends the token, and checks the account on scheduled runs             |
| `instagram-disconnect`     | Admin                  | Deletes the token and stops everything that uses it                     |
| `send-private-reply`       | Supabase Cron          | Answers comments. See [instagram-sending.md](instagram-sending.md)      |
| `sync-instagram-media`     | Admin                  | Saves the details of the account's reels and posts                      |

Admin functions need the admin's Supabase JWT. Supabase checks it first, then the function checks it again along with `profiles.role = 'admin'`. `instagram-callback` can't receive a JWT, because a browser redirect from Instagram doesn't carry one. It relies on the OAuth state instead. `refresh-instagram-token` accepts either the cron secret or the admin's JWT.

## Environment variables

### Edge Function secrets

Set with `npx supabase secrets set --env-file supabase/functions/.env`, from [`.env.example`](../supabase/functions/.env.example).

| Name                        | Required      | Value                                                                                  |
| --------------------------- | ------------- | -------------------------------------------------------------------------------------- |
| `INSTAGRAM_APP_ID`          | yes           | Instagram app ID from **Business login settings**. Not the Meta app ID                 |
| `INSTAGRAM_APP_SECRET`      | yes           | Instagram app secret from the same page                                                |
| `META_APP_SECRET`           | yes           | App secret from **App settings > Basic**, for webhook signatures                       |
| `META_WEBHOOK_VERIFY_TOKEN` | yes           | Random string, also entered in Meta's webhook settings                                 |
| `SITE_URL`                  | yes           | Where the admin returns after login. Origin only, `https` (or `http://localhost:3000`) |
| `CRON_SECRET`               | for both jobs | Random string. Without it, scheduled calls are refused                                 |
| `META_GRAPH_API_VERSION`    | no            | Defaults to `v27.0`                                                                    |

Supabase provides `SUPABASE_URL` and `SUPABASE_SECRET_KEYS` (or the older `SUPABASE_SERVICE_ROLE_KEY`). Don't set them.

### Next.js app

No Instagram values. It needs only `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `ADMIN_EMAIL` and `NEXT_PUBLIC_SITE_URL`.

## Login

1. The admin clicks **Connect Instagram**. The function creates a random 256-bit state and stores only its SHA-256 hash, tied to the admin, for 10 minutes. Starting another login cancels the earlier one.
2. The browser goes to `https://www.instagram.com/oauth/authorize`. The app refuses to open any other address.
3. Instagram returns to `instagram-callback`. The state works once, and only while the person who started it is still an admin.
4. The function exchanges the code for a 1-hour token and that for a 60-day token. It then reads the account ID, username, name, type and profile picture.
5. The browser returns to `SITE_URL/admin/instagram` with a fixed result code. The path is fixed and nothing in the request can change the target, so it can't be used as an open redirect.

Reconnecting works only with the account that is already connected. To switch accounts, disconnect first.

## Tokens

- The token is encrypted in **Supabase Vault**. `private.instagram_tokens` keeps only a reference and the expiry date.
- Only Edge Functions can read it, through `get_instagram_connection()`. Neither the admin nor the Next.js app can. Anyone with owner access to the Supabase project's database can, as with any Vault secret.
- Meta's error messages are cleaned of tokens and secrets before they're logged or shown.
- A token lasts 60 days. [Meta extends it](https://developers.facebook.com/docs/instagram-platform/reference/refresh_access_token) by another 60 once it's at least 24 hours old and while it hasn't expired. The daily job does that during its last 30 days, so it has about 30 tries. An expired token can't be extended: log in again.

### Schedule the jobs

1. In Supabase, enable the **Cron** and **pg_net** integrations.
2. Run this once in the SQL Editor, with your own values. The secret must be the same as the Edge Function secret `CRON_SECRET`:

   ```sql
   select private.schedule_jobs('https://<project-ref>.supabase.co', '<CRON_SECRET>');
   ```

Run it again after changing the URL or the secret. It replaces the existing jobs. Don't save the query with the secret in it.

| Job                       | When                | Calls an Edge Function                                         |
| ------------------------- | ------------------- | -------------------------------------------------------------- |
| `send-private-reply`      | every minute        | only when a comment or message is due and may be sent          |
| `refresh-instagram-token` | daily, 3:00 (India) | only while an account with a valid token is connected          |
| `purge-webhook-events`    | daily, 2:45 (India) | never: deletes old events, messages and Cron history in the DB |

If the daily token job doesn't run, the status becomes **Not verified** after 2 days. [supabase-limits.md](supabase-limits.md) explains what else can stop it.

**How the functions are protected.** The database keeps the URL and secret in Supabase Vault, and the job definitions don't contain them. The functions compare the `x-cron-secret` header in constant time and refuse everything else. `pg_net` keeps the request with its header in `net.http_request_queue` until it's sent, and [Supabase warns](https://supabase.com/docs/guides/functions/schedule-functions) that any role that can log in to the database can read it there. That's why this is a separate secret, which can only start these jobs, and not the project's secret key.

## Status

| Status              | Meaning                                                                  | What to do                                 |
| ------------------- | ------------------------------------------------------------------------ | ------------------------------------------ |
| Connected           | Meta confirmed the account within the last 2 days                        | Nothing                                    |
| Not verified        | The last check is too old, or Meta gave no clear answer                  | Check the connection                       |
| Permission refused  | Meta refused an action (codes 10, 200 to 299)                            | Check permissions, app role and App Review |
| Permissions missing | Not all three permissions were granted at login                          | Reconnect with all of them on              |
| Access lost         | Meta rejected the token (code 190), for example after access was removed | Reconnect                                  |
| Expired             | 60 days passed without a refresh                                         | Reconnect                                  |
| Disconnected        | No account is connected                                                  | Connect                                    |

## Reels and posts

**Sync now** on `/admin/reels` starts `sync-instagram-media`. It answers at once and continues in the background while the page shows progress. It reads `graph.instagram.com/<version>/<account ID>/media` in pages of 100 and saves each page as it arrives.

- **What is stored:** the details and Meta's own links. Images and videos are never copied; the browser loads previews straight from Meta. Those links can stop working, and then a placeholder shows until the next sync.
- **No duplicates:** posts are matched by Instagram's media ID. A sync never changes a post's product.
- **Posts that disappear** are marked "Not found since", not deleted. This happens only after a sync that read every page. They're restored if Instagram returns them again. A post with automations can't be deleted from the database.
- **Rate limits:** a sync stops at 80% of Meta's reported usage, or when Meta returns a rate limit error. **Sync now** then stays blocked for the time Meta gives, or 15 to 60 minutes if it gives none. The next sync starts again from the newest post.
- **Very large accounts:** Meta lists at most the newest 10,000 posts. Older saved posts are left as they are. A sync also stops after 100 seconds.
- **Not included:** stories.

Meta's reference marks `caption` and `media_product_type` as available with Facebook Login only. The sync asks for them anyway. If Meta refuses with code 100, it continues without them: captions stay empty, and reels are recognised by their `/reel/` link.

## Limits of Meta's documentation

- **Granted permissions** are reported only at login. I found no documented way to read them later for Instagram Login, so a permission removed afterwards shows up when Meta refuses an action.
- **Revoking access** has no documented API call for Instagram Login. Disconnecting deletes our token, but the app stays authorised until the owner removes it in Instagram's settings. Meta may keep sending comment events until then. They're acknowledged and not stored.
- **Deauthorize callback**: the dashboard has a field for one, but its format isn't documented for Instagram Login, so it isn't implemented. The daily check finds removed access instead.

## Disconnect

Deletes the token from Vault, cancels waiting replies and switches automations off. The account row, reels and message logs stay. It works even when Meta can't be reached.
