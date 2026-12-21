# Instagram proof of concept (Meta Unified Login)

Connects one Instagram professional account through Meta's **Instagram API with Unified Login** (`graph.facebook.com`), receives a real comment and sends one private reply. Verified against Meta Graph API `v27.0` (`graph.facebook.com`) using a Business Integration System User Access Token.

**Read-only Meta checks verified (`debug_token`, profile, media, comments, `subscribed_apps`); live automated messaging & webhook delivery still require deployment to hosted Supabase + App Review.** Fill in [Results](#results) after running live tests.

## Likely blockers

1. **Comment events may need Advanced Access and a Live app.** The [webhook setup page](https://developers.facebook.com/documentation/instagram-platform/webhooks/setup) says "Advanced Access is required for `comments` and `live_comments` notifications" and the app "must be published or **Live**". It gives no exception for your own account. The [overview](https://developers.facebook.com/docs/instagram-platform/overview) says Standard Access is all you need for an account you own. Meta's pages disagree, so step 5 is the real test. If no comment arrives, this is the first thing to suspect.
2. **Advanced Access needs App Review and Business Verification.** Verification requires an admin of a Meta business portfolio. It must be finished before the app can be published.
3. **App Review wants a working app.** It asks for a screencast per permission, test instructions and at least one successful API call. Steps 1 to 4 give you those calls.
4. **The public pages need final text.** `/privacy`, `/terms` and `/data-deletion` still contain placeholder text and must be online at a public address before review.

## What Meta requires

| Topic                    | Finding                                                                                                                                                                          |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Account                  | Professional (business or creator) and **public**. Connected to the Meta Business Portfolio / App without legacy Instagram Login                                                  |
| App                      | Type **Business** with **Instagram API with Unified Login** (`META_APP_ID`, `META_APP_SECRET`, optional `META_CONFIGURATION_ID`)                                                |
| System User Token        | Generated in Business Portfolio / Unified Login (`EAA...`), verified via `GET https://graph.facebook.com/v27.0/debug_token`, stored encrypted in **Supabase Vault**              |
| OAuth (optional)         | `GET https://www.facebook.com/v27.0/dialog/oauth` (`config_id`) + `GET https://graph.facebook.com/v27.0/oauth/access_token`                                                      |
| Token Refresh            | System User tokens do **not** expire on a 60-day schedule (`expires_at: 0` in `/debug_token`). Legacy `ig_refresh_token` is never called; daily Cron verifies validity instead  |
| Permissions              | `instagram_basic`, `instagram_manage_comments`, `instagram_manage_messages`                                                                                                      |
| Profile & Media          | `GET https://graph.facebook.com/v27.0/<IG_ID>?fields=id,username,name,profile_picture_url` (`account_type` is omitted on `graph.facebook.com`); `GET .../<IG_ID>/media`         |
| Comments & Replies       | `GET .../<MEDIA_ID>/comments`; `POST .../<COMMENT_ID>/replies` (public comment reply)                                                                                            |
| Subscription             | `POST https://graph.facebook.com/v27.0/<IG_ID>/subscribed_apps?subscribed_fields=comments,messages`                                                                              |
| Private reply            | `POST https://graph.facebook.com/v27.0/<IG_ID>/messages` with `recipient.comment_id`. One per comment, within 7 days. Follow-ups only after reply within 24 hours                |
| App modes                | Development: only people with a role on the app. Live: anyone, with approved permissions                                                                                         |
| Standard Access          | Accounts you own or manage and have added to the app                                                                                                                             |
| Advanced Access          | Accounts you don't own, plus live `comments` webhooks from external users. Needs App Review and Business Verification                                                            |

Legacy `graph.instagram.com`, `api.instagram.com`, `instagram_business_*` scopes, and `INSTAGRAM_APP_ID` / `INSTAGRAM_APP_SECRET` are **not** used.

## Setup

### 1. Instagram

1. In the Instagram app, switch the account to **Professional** (business or creator).
2. Make the account **public**.
3. Publish at least one reel with comments on.
4. Have a second Instagram account ready to write the test comment.

### 2. Meta app

At <https://developers.facebook.com/apps>:

1. **Create app**, use case **Other**, type **Business**. Connect your business portfolio if you have one.
2. In the app, open **Use cases → Manage messaging and content on Instagram → Customize → API setup with Unified login**.
3. Connect the Instagram Professional account and generate the Business Integration **System User access token** with `instagram_basic`, `instagram_manage_comments`, and `instagram_manage_messages`.
4. If also using the Unified Login OAuth dialog (`META_CONFIGURATION_ID`), add the **OAuth redirect URI** shown on `/admin/instagram`:
   `https://<project-ref>.supabase.co/functions/v1/instagram-callback`
5. Open **App settings → Basic** and copy the **App ID** (`META_APP_ID`) and **App secret** (`META_APP_SECRET`). Set `INSTAGRAM_ACCOUNT_ID` and `INSTAGRAM_ACCESS_TOKEN` in `supabase/functions/.env`.

### 3. Supabase

```bash
npx supabase login
npx supabase link --project-ref <project-ref>
npm run supabase:push:dry-run
npm run supabase:push
cp supabase/functions/.env.example supabase/functions/.env   # fill it in
npx supabase secrets set --env-file supabase/functions/.env
npm run supabase:functions:deploy
```

`SITE_URL` is where you return after the login, for example `http://localhost:3000`.

### 4. Webhook (after deploying)

1. In **API setup with Instagram login**, find the webhook section and click **Configure**.
2. Enter the callback URL `https://<project-ref>.supabase.co/functions/v1/instagram-webhook` and your `META_WEBHOOK_VERIFY_TOKEN`. Click **Save**.
3. Select **comments** and **messages**. Accounts receive every field chosen here, whatever the app asks for.
4. Optional, after connecting the account: click **Test** next to `comments`. The sample appears as **Ignored**. It proves that the address works, not that real comments arrive.

## Run the test

On `/admin/instagram`, in order:

1. **Connect Instagram**, with all three permissions on.
2. Click **Check connection**, then compare the username, account ID and type that Meta returned.
3. **Fetch reel**.
4. **Subscribe**.
5. From the second account, comment on the reel. Then click **Check for comments**.
6. **Send test reply** and look for it in the second account's inbox or message requests.

**Stop if a step fails.** The page shows Meta's message. Codes 10 and 200 to 299 mean a permission or access-level problem, 190 an invalid token.

### If no comment arrives in step 5

1. Check that the account is public and the comment came from another account.
2. Click **Test** in the dashboard. If the sample doesn't appear, the webhook address, token or secrets are wrong.
3. If the sample appears but real comments don't, you have most likely hit blocker 1. Then:
   1. Finish the privacy, terms and data deletion pages and deploy the site.
   2. In **App settings > Basic**, fill in the display name, contact email, privacy policy URL, terms URL, data deletion URL, category, purpose and a 1024 × 1024 icon.
   3. Complete **Business verification** (**Settings > Basic > Verification**).
   4. In **API setup with Instagram login**, open **Complete app review** and click **Continue to app review**. Request Advanced Access to the three permissions, with a screencast and test instructions for each.
   5. After approval, switch the app to **Live**, subscribe again and repeat step 5.

## Safety

- The access token is encrypted in Supabase Vault. Only the Edge Functions can read it. See [instagram-integration.md](instagram-integration.md).
- The test reply is a fixed text without a link, and a database constraint rejects links. Each comment gets at most one. If Meta gives no clear answer, it is never sent again.
- While `automations.enabled` is off, the webhook only stores comments and messages. After that, see [instagram-sending.md](instagram-sending.md).
- To test again later, switch automations off, write a new comment and choose **Send test reply** on it. Comments that arrive while automations are on can't be used for tests.
- `automations.enabled` can't be switched on (`DK020`) until the account is connected with all permissions, subscribed, and one private reply was accepted by Meta. Each automation also needs an affiliate link approved for Instagram DM (`DK010`).
- A daily job extends the token once you [schedule it](instagram-integration.md#schedule-the-jobs).
- `webhook_events`, `instagram_test_replies` and `message_logs` contain personal data. Include them in deletion requests.

## Results

| Step              | Date | Result from Meta |
| ----------------- | ---- | ---------------- |
| 1. Connect        |      |                  |
| 2. Verify         |      |                  |
| 3. Reel           |      |                  |
| 4. Subscribe      |      |                  |
| 5. Real comment   |      |                  |
| 6. Private reply  |      |                  |
| Secret that signs |      |                  |
