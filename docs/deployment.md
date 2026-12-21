# DealKhoj Production Deployment Runbook

> **Execution status:** This repository is code-complete and verified locally against ESLint, TypeScript, Vitest (613+ mocked/PGlite tests), and Next.js Webpack production build. **Live deployment to Netlify + hosted Supabase and live Meta/Instagram App Review verification have NOT yet been executed.** Do not mark production go-live complete until every step in Sections 7–11 passes on live infrastructure.

---

## 1. Architecture & Hosting Selection (Zero Monthly Cost)

### 1.1 Verified Frontend Hosting Comparison

| Provider / Free Plan | Commercial Affiliate Use Permitted? | Next.js 16 Compatibility | Decision |
| --- | --- | --- | --- |
| **Netlify Free** | **Yes** — explicitly permits commercial websites and affiliate marketing in Terms of Service | **Full** via `@netlify/plugin-nextjs` (App Router, Server Actions, Proxy middleware, `cacheComponents: true`, `partialPrefetching: true`, Node.js runtime) | **SELECTED** |
| **Vercel Hobby** | **No** — strictly restricted to personal / non-commercial use; affiliate marketing violates Hobby Terms | Full | **REJECTED** |
| **Cloudflare Workers Free** | Yes | Partial via `@opennextjs/cloudflare`; strict **10 ms CPU limit** per request risks 503 failures on dynamic SSR/RSC routes | **NOT SELECTED** |

### 1.2 Stack Summary
- **Frontend:** Next.js 16 hosted on **Netlify Free** (`$0/month`, automatic HTTPS, zero Express server, zero Docker). Configured in [`netlify.toml`](../netlify.toml).
- **Backend / DB / Storage / Jobs:** Hosted **Supabase Free** (`$0/month` — PostgreSQL + RLS + Vault, Private Storage `product-images` bucket, Deno Edge Functions, `pg_cron` + `pg_net`).
- **Instagram Automation:** Meta **Instagram API with Instagram Login** (`graph.instagram.com`, v27.0) triggered only by official Meta webhooks and Supabase Cron.

---

## 2. Environment Separation & Variables

Always maintain **two completely separate Supabase projects** (Development vs. Production) and separate Meta apps or callback secrets so test data never mixes with live customer webhooks. Never commit `.env.local` or `supabase/functions/.env`.

### 2.1 Next.js Frontend Variables (Set in Netlify UI → Site Configuration → Environment Variables)

Template: [`.env.example`](../.env.example).

| Variable | Scope | Production Value & Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_SITE_URL` | Public | `https://<your-site>.netlify.app` or your custom HTTPS domain (no trailing slash) |
| `NEXT_PUBLIC_SUPABASE_URL` | Public | Production Supabase Project URL (`https://<prod-ref>.supabase.co`) |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Public | Production Supabase `sb_publishable_...` (or anon) key |
| `NEXT_PUBLIC_PRODUCT_IMAGE_MAX_MB` | Public | `5` (cannot exceed `product-images` bucket 5 MB limit) |
| `IMAGE_OPTIMIZATION` | Server | `off` recommended on Netlify Free so product images stream directly from `/media/product-images/*` without consuming image optimization quota, or `on` if preferred |
| `SUPABASE_SECRET_KEY` | **Secret** | Production Supabase `sb_secret_...` (service role) key. **Never** prefix with `NEXT_PUBLIC_` |
| `ADMIN_EMAIL` | **Secret** | Exact email of the single production Supabase Auth admin user |
| `META_APP_SECRET` | **Secret** | Leave empty (Meta webhooks go to the `instagram-webhook` Edge Function, not `/api/webhooks/instagram`) |
| `META_WEBHOOK_VERIFY_TOKEN` | **Secret** | Leave empty on Next.js when using the Edge Function |
| `CRON_SECRET` | **Secret** | Strong random 64-char hex secret (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`). Same value used by `/api/cron/product-images-cleanup` and Supabase Cron |

### 2.2 Supabase Edge Function Secrets (`supabase/functions/.env`, uploaded via CLI)

Template: [`supabase/functions/.env.example`](../supabase/functions/.env.example). DealKhoj uses **Meta Unified Login** (`graph.facebook.com`); legacy `INSTAGRAM_APP_ID` / `INSTAGRAM_APP_SECRET` are **not** used.

| Secret | Value |
| --- | --- |
| `META_APP_ID` | Meta Dashboard → **App settings → Basic → App ID** |
| `META_APP_SECRET` | Meta Dashboard → **App settings → Basic → App secret** (used for `/debug_token` and webhook signature verification) |
| `META_CONFIGURATION_ID` | Optional Facebook Login for Business Configuration ID under **API setup with Unified login** |
| `INSTAGRAM_ACCOUNT_ID` | Connected Instagram Professional Account ID (`178414...`) |
| `INSTAGRAM_ACCESS_TOKEN` | Generated Business Integration System User Access Token (stored in Supabase Vault when the admin clicks **Connect Instagram**) |
| `META_WEBHOOK_VERIFY_TOKEN` | Random 32-byte hex secret matching Meta webhook configuration |
| `SITE_URL` | Exact HTTPS origin (`https://<your-site>.netlify.app`, no path, no trailing slash) |
| `META_GRAPH_API_VERSION` | `v27.0` |
| `CRON_SECRET` | Same random secret used by Supabase Cron `schedule_jobs()` |

Supabase injects `SUPABASE_URL` and `SUPABASE_SECRET_KEYS` automatically into Edge Functions; do not set them manually.

---

## 3. Supabase Production Provisioning (Exact CLI & SQL Commands)

The repository includes the Supabase CLI (`supabase@^3.6.0`) as a dev dependency. All CLI commands below run from inside `automation-reply/`.

### 3.1 Link Project & Push Migrations

```powershell
Set-Location automation-reply
npx supabase login
npx supabase link --project-ref <prod-project-ref>
npm run supabase:push:dry-run
npm run supabase:push
npm run supabase:types
```

> **Important:** Do **not** run `supabase db reset` or pass `--include-seed` against production (`supabase/seed.sql` contains `[DEV]` sample rows).

### 3.2 Verify Storage Bucket & Policies

Migration `20261217000000_product_images.sql` creates the private `product-images` bucket (`5242880` bytes = 5 MB cap; MIME whitelist `image/jpeg`, `image/png`, `image/webp`) and strict storage policies (`no overwrite/upsert/move`). Verify in **Supabase SQL Editor**:

```sql
select id, public, file_size_limit, allowed_mime_types
from storage.buckets
where id = 'product-images';

select policyname, cmd, roles
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
order by policyname;
```

### 3.3 Verify Row Level Security (RLS) on All Public Tables

Run in **Supabase SQL Editor** to confirm every table in `public` has RLS enabled and `anon` holds zero direct table grants:

```sql
select tablename, rowsecurity
from pg_tables
where schemaname = 'public'
order by tablename;

select table_name, privilege_type
from information_schema.role_table_grants
where grantee = 'anon' and table_schema = 'public';
-- Expected: 0 rows returned for anon table grants.
```

### 3.4 Auth Settings & Single Admin Provisioning

1. In Supabase Dashboard → **Authentication → Sign In / Providers → Email**:
   - Disable **Allow new users to sign up**.
   - Keep **Confirm email** enabled.
2. In **Authentication → URL Configuration**:
   - **Site URL**: `https://<your-domain>`
   - **Redirect URLs**: add `https://<your-domain>/auth/confirm`
3. In **Authentication → Emails → Reset Password**, replace the link URL with:
   ```html
   <a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/reset-password">Reset password</a>
   ```
4. In **Authentication → Users → Add user → Create new user**:
   - Enter `ADMIN_EMAIL` and a 12+ character password.
   - Check **Auto Confirm User**.
5. Promote the user in **Supabase SQL Editor**:
   ```sql
   update public.profiles
   set role = 'admin'
   where email = lower('<ADMIN_EMAIL>');

   select p.id, p.email, p.role, u.email_confirmed_at
   from public.profiles p
   join auth.users u on u.id = p.id
   where p.role = 'admin';
   ```
   Confirm exactly **1 row** is returned with `role = 'admin'`.

### 3.5 Deploy Edge Functions & Set Secrets

```powershell
Set-Location automation-reply
Copy-Item supabase/functions/.env.example supabase/functions/.env
# Edit supabase/functions/.env with production values (do not commit!)
npx supabase secrets set --env-file supabase/functions/.env
npm run supabase:functions:deploy
```

Verify deployed functions in **Supabase Dashboard → Edge Functions** (`instagram-connect`, `instagram-callback`, `instagram-account-status`, `refresh-instagram-token`, `instagram-disconnect`, `instagram-webhook`, `send-private-reply`, `instagram-test-reply`, `sync-instagram-media`, `health`). Note `config.jsonc` disables JWT verification only on `instagram-callback`, `instagram-webhook`, `refresh-instagram-token`, `send-private-reply`, and `health` (which enforce OAuth state, HMAC-SHA256 webhook signatures, or `x-cron-secret`).

### 3.6 Schedule Background Cron Jobs

1. In Supabase Dashboard → **Integrations**, enable **Cron (`pg_cron`)** and **pg_net**.
2. In **SQL Editor**, register the three database/Edge Function schedules (replace `<prod-ref>` and `<CRON_SECRET>`, and **do not save the SQL snippet** with the secret):
   ```sql
   select private.schedule_jobs('https://<prod-ref>.supabase.co', '<CRON_SECRET>');
   ```
   This schedules:
   - `send-private-reply` (every minute — sends an HTTP call only when queue work is due)
   - `refresh-instagram-token` (daily at 03:00 IST)
   - `purge-webhook-events` (daily at 02:45 IST — runs retention cleanup directly inside PostgreSQL)
3. Schedule orphaned product-image cleanup daily against the Netlify route (replace `<your-domain>` and `<CRON_SECRET>`):
   ```sql
   select cron.schedule(
     'product-images-cleanup',
     '30 21 * * *',
     $$
     select net.http_post(
       url := 'https://<your-domain>/api/cron/product-images-cleanup',
       headers := jsonb_build_object('Authorization', 'Bearer <CRON_SECRET>')
     );
     $$
   );
   ```
   *(21:30 UTC = 03:00 IST)*

---

## 4. Netlify Frontend Deployment (Zero Cost, HTTPS)

### Option A: Git-Connected Auto-Deploy (Recommended)
1. Push the repository to a private GitHub/GitLab/Bitbucket repository (ensure `.env.local` and `supabase/functions/.env` remain git-ignored).
2. In Netlify Dashboard → **Add new site → Import an existing project**.
3. Set **Base directory** to `automation-reply` (if `package.json` lives inside `automation-reply/`, otherwise leave blank if repo root is `automation-reply/`). Verify build command `npm run build` and publish directory `.next`.
4. Add all Next.js production environment variables from Section 2.1.
5. Trigger deploy; verify automatic HTTPS certificate is active.

### Option B: Netlify CLI Deploy (From `automation-reply/`)
If deploying directly without Git CI:
```powershell
Set-Location automation-reply
npx netlify-cli login
npx netlify-cli init
npx netlify-cli env:import .env.production   # do not commit .env.production
npx netlify-cli deploy --build --prod
```

---

## 5. Meta App, OAuth, Webhooks, & App Review Configuration

1. **Meta App Setup (`developers.facebook.com/apps`)**:
   - Use your **Business** type app with **Manage messaging and content on Instagram → API setup with Unified login**.
   - Ensure the Instagram Professional account (`INSTAGRAM_ACCOUNT_ID`) is connected and the Business Integration System User token (`INSTAGRAM_ACCESS_TOKEN`) has `instagram_basic`, `instagram_manage_comments`, and `instagram_manage_messages`.
2. **Meta App Settings → Basic**:
   - **Privacy Policy URL**: `https://<your-domain>/privacy`
   - **Terms of Service URL**: `https://<your-domain>/terms`
   - **User Data Deletion → Data Deletion Instructions URL**: `https://<your-domain>/data-deletion`
3. **Unified Login OAuth Redirect URI (Optional if using System User init)**:
   - `https://<prod-ref>.supabase.co/functions/v1/instagram-callback`
4. **Webhook Configuration (API setup with Unified login)**:
   - Callback URL: `https://<prod-ref>.supabase.co/functions/v1/instagram-webhook`
   - Verify token: your `META_WEBHOOK_VERIFY_TOKEN`
   - Subscribe fields: **`comments`** and **`messages`**
5. **App Review (Required for Live Public Comment Webhooks & Non-Tester Users)**:
   - Complete **Business Verification** under Meta App Settings → Basic.
   - Connect your account first in Development mode (`/admin/instagram` → **Connect Instagram**), verify status, fetch a reel, subscribe, and verify test reply calls.
   - Submit App Review for `instagram_basic`, `instagram_manage_comments`, and `instagram_manage_messages`.
   - Provide screencasts showing: (a) admin connecting Instagram via OAuth, (b) selecting a reel & creating keyword trigger, (c) receiving a comment and sending one private DM reply with affiliate disclosure.
   - After approval, toggle Meta App Mode to **Live**, then re-verify webhook subscription on `/admin/instagram`.

---

## 6. Monitoring & Operations

DealKhoj monitors operational health live at **`/admin/system-health`** (and public liveness at **`/api/health`**):

| Signal | Where Monitored | Alert Threshold |
| --- | --- | --- |
| **Expired / invalid Instagram token** | `/admin/system-health` (`Instagram token & connection`) & `/admin/instagram` | Warns `<= 14` days before expiry (`EXPIRY_WARNING_DAYS`); Errors on `token_invalid`, `expired`, `missing_permissions`, `permission_denied` |
| **Failed webhooks** | `/admin/system-health` (`Webhook status`) & `/admin/webhook-events` | Warns on any failed signature/processing event in last 24h |
| **Failed / stuck queue jobs** | `/admin/system-health` (`Message queue`, `Worker execution`) & `/admin/messages` | Warns on `failed_jobs_24h > 0` or `uncertain_jobs > 0`; Errors on any job/event overdue `> 10` minutes |
| **Database connectivity & migration errors** | `/admin/system-health` (`Database connectivity & migrations`, `Supabase API reachable`) | Errors on unreachable auth health (`5s` timeout), failed `get_published_products`, or missing RPCs |
| **Edge Function monthly usage** | `/admin/system-health` (`Edge Function calls this month`) | Warns at **80%**, Errors at **100%** of `platform.edge_invocations_per_month` (`500,000` default) |
| **Supabase Storage usage** | `/admin/system-health` (`Supabase storage usage` via `get_storage_health()`) | Warns at **80%**, Errors at **100%** of `platform.storage_mb` (`1,000 MB` default = 1 GB Free limit) |

**Recommended free uptime ping (optional):** Add a free uptime monitor (e.g., UptimeRobot / Better Stack free tier or scheduled GitHub Actions ping) hitting `GET https://<your-domain>/api/health` once daily. Note that `/api/health` performs a stateless check and does **not** touch the Supabase database; real `/shop` visits or `/admin` logins are what keep Supabase Free from auto-pausing.

---

## 7. Free-Tier Limitations & Project Inactivity Pauses

See also [`docs/supabase-limits.md`](supabase-limits.md):

1. **Supabase Free Inactivity Pause**:
   - Supabase pauses Free-tier projects after **7 days of low database activity** (warning email sent ~7 days prior).
   - While paused: `/shop`, `/admin`, webhooks, `pg_cron`, and token refresh stop. Meta retries webhooks for up to ~36h; queued jobs past 7 days expire; tokens untouched for 60 days expire and require OAuth reconnect.
   - **Mitigation:** Regular admin logins or public `/shop` visits prevent pausing (`pg_cron` alone may not count as external traffic).
2. **Supabase Free Quotas**:
   - **Database:** 500 MB (keep `webhooks.retention_days` around 30d and `messages.retention_days` around 90d, and use **Settings → Retention purge** or daily `purge-webhook-events` cron).
   - **Edge Functions:** 500,000 invocations/month (database-level precheck ensures idle months consume ~30 calls/month).
   - **Storage / Egress:** 1 GB Storage / 5 GB Egress/month (monitored by `/admin/system-health`).
   - **Logs:** 1 day retention on Free plan; keep `audit_logs` / `message_logs` for diagnostic history.
   - **Automatic backups:** None on Free tier (use Section 8).
3. **Netlify Free Quotas**:
   - **300 credits/month pool** (hard-capped: ~15 GB bandwidth or ~20 production deploys or ~30 GB-hours compute). Exhausting credits pauses the site until the monthly reset without surprise billing.
   - Batch edits before deploying and keep `IMAGE_OPTIMIZATION=off` if serving images close to bandwidth/transform limits.

---

## 8. Backup & Recovery Procedures

Because **Supabase Free includes no automatic point-in-time backups**, perform periodic exports:

1. **Application Data & Analytics Export (Built-in Admin UI)**:
   - Export products regularly via `/api/admin/export/products` (button on `/admin/products`).
   - Export analytics aggregates via `/api/admin/export/analytics` (button on `/admin/analytics`).
2. **Full PostgreSQL Logical Backup (`pg_dump` or Supabase CLI)**:
   ```powershell
   # Requires Postgres connection string from Supabase Project Settings -> Database
   npx supabase db dump --linked --role-only -f backup-roles.sql
   npx supabase db dump --linked -f backup-schema.sql
   npx supabase db dump --linked --data-only -f backup-data.sql
   ```
   *(Store backup SQL dumps securely offline / encrypted; they contain `audit_logs` and message history.)*
3. **Storage Bucket Recovery**:
   - Keep original product images backed up locally in a cloud drive folder; `product-images` files can be re-uploaded per product via `/admin/products/[id]` if ever needed.
4. **Paused Project Recovery**:
   - Click **Restore project** in Supabase Dashboard → Open **`/admin/system-health`** → Re-run **`private.schedule_jobs(...)`** if needed → Verify or reconnect Instagram on **`/admin/instagram`**.
5. **Admin Lockout Recovery**:
   - Use `/forgot-password` (delivers `token_hash` confirmation email to `ADMIN_EMAIL`), or trigger **Send password recovery** from **Supabase Authentication → Users**.

---

## 9. End-to-End Production Test Runbook

Execute steps 1–13 **in order** on the live deployed URL before announcing production readiness, and record the observed result for each step:

| Step | Action | Expected Verification | Status |
| --- | --- | --- | --- |
| 1 | Login to DealKhoj admin (`/login`) | Enters `/admin/dashboard`; non-admin emails/visitors denied | **PENDING LIVE DEPLOY** |
| 2 | Add a product (`/admin/products/new`) + upload image | Product created with `DK-xxxx`, verified manual price date, `ready` image | **PENDING LIVE DEPLOY** |
| 3 | Add an approved affiliate link (`/admin/affiliate-links/new`) | HTTPS URL saved verbatim; `instagram_dm` (and `public_page` if enabled) explicitly confirmed | **PENDING LIVE DEPLOY** |
| 4 | Connect Instagram (`/admin/instagram`) | OAuth state succeeds; returns to `/admin/instagram` as **Connected** with all 3 permissions | **PENDING LIVE DEPLOY** |
| 5 | Synchronize a reel (`/admin/reels` → **Sync now**) | Published reel appears; attach product to reel | **PENDING LIVE DEPLOY** |
| 6 | Create an automation (`/admin/automations/new`) | Trigger keyword `LINK`, product + approved DM link + disclosure attached | **PENDING LIVE DEPLOY** |
| 7 | Enable the automation + global automation toggle | Automation status is **Active** (after POC reply check passes) | **PENDING LIVE DEPLOY** |
| 8 | Comment `LINK` from another eligible public Instagram account | Real user comment created on the connected account's synced reel | **PENDING LIVE META** |
| 9 | Receive the webhook (`/admin/webhook-events`) | Valid `X-Hub-Signature-256` event stored (`status = processed`, `reason_code = reply_queued`) | **PENDING LIVE META** |
| 10 | Process the message queue (`/admin/messages`) | Job moves `pending` → `processing` → `accepted` with Meta `meta_message_id` | **PENDING LIVE META** |
| 11 | Receive the correct private reply | Second Instagram account receives DM with exact product price/link/disclosure | **PENDING LIVE META** |
| 12 | Verify message logs & System Health | `/admin/messages` shows `accepted`, 1 attempt, masked PII; `/admin/system-health` all green | **PENDING LIVE META** |
| 13 | Verify public product page (`/shop` if enabled) | `/shop` & `/shop/DK-xxxx` render product, verified price date, disclosure, and `sponsored` button; `/privacy`, `/terms`, `/data-deletion` load over HTTPS | **PENDING LIVE DEPLOY** |

---

## 10. Final Manual Configuration Checklist

- [ ] Provision **separate** Production Supabase project (no `seed.sql` loaded).
- [ ] Run `npm run supabase:push:dry-run` and `npm run supabase:push` against Production project.
- [ ] Confirm RLS enabled on all `public` tables and zero `anon` table grants.
- [ ] Confirm `product-images` bucket is private with `5 MB` cap and storage policies active.
- [ ] Disable public signup in Supabase Auth; configure Site URL, `/auth/confirm` redirect URL, and `token_hash` reset email template.
- [ ] Create single admin user in Supabase Auth and promote `profiles.role = 'admin'` via SQL Editor.
- [ ] Set `supabase/functions/.env` secrets (separate production Meta credentials, no token env var) and run `npx supabase secrets set` + `npm run supabase:functions:deploy`.
- [ ] Enable `pg_cron` + `pg_net` in Supabase and run `select private.schedule_jobs(...)` + schedule `product-images-cleanup`.
- [ ] Connect Git repo (or deploy via `netlify-cli`) on **Netlify Free**, configure all Next.js environment variables (`ADMIN_EMAIL`, `NEXT_PUBLIC_SITE_URL`, `SUPABASE_SECRET_KEY`, etc.), and confirm HTTPS works.
- [ ] Configure Meta App Dashboard Basic URLs (`/privacy`, `/terms`, `/data-deletion`), OAuth Redirect URI (`/functions/v1/instagram-callback`), Webhook Callback URL (`/functions/v1/instagram-webhook`), and complete Business Verification + App Review before switching Meta app to **Live**.
- [ ] Run and sign off all 13 steps of the End-to-End Production Test Runbook above.
