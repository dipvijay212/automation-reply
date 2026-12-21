# DealKhoj

A single-admin affiliate marketing and Instagram automation system. DealKhoj replaces Linktree (a public link-in-bio page and an optional product page) and Manychat (keyword-triggered replies to Instagram comments and DMs) for our own Instagram account. It uses only the official Meta Instagram APIs.

> **Status: Application code complete; production deployment & live Meta test pending.** All admin modules, public catalogue, security controls, and automated Vitest/PGlite suites are implemented. See [`docs/deployment.md`](docs/deployment.md) before going live with hosted Supabase, Netlify Free, and Meta App Review.

## Tech stack

| Area            | Choice                                                             |
| --------------- | ------------------------------------------------------------------ |
| Framework       | Next.js 16 (App Router, Cache Components, Partial Prefetching)     |
| Language        | TypeScript (strict, `noUncheckedIndexedAccess`)                    |
| Styling         | Tailwind CSS v4 with semantic design tokens (no component library) |
| Database        | Supabase PostgreSQL with Row Level Security                        |
| Auth            | Supabase Auth (email + password, single admin)                     |
| Storage         | Supabase Storage                                                   |
| Background jobs | Supabase Edge Functions (Deno) + Supabase Cron                     |
| Forms           | React Hook Form + Zod                                              |
| Charts          | Recharts                                                           |
| Icons / toasts  | Lucide React, Sonner                                               |

It doesn't use Express, MongoDB, shadcn/ui, Docker, paid AI services, Manychat or Linktree.

## Prerequisites

- Node.js **22.12 or newer** (`.nvmrc` pins 24)
- npm
- A hosted [Supabase](https://supabase.com) project (the free tier works, [with limits](docs/supabase-limits.md))
- For the Instagram features in later phases: a Meta developer app and an Instagram professional (Business or Creator) account

Docker isn't needed. Development runs against the hosted Supabase project, and the Supabase CLI is installed as a dev dependency.

## Getting started

```bash
# 1. Install dependencies
npm install

# 2. Create your local environment file and fill in the values
cp .env.example .env.local

# 3. Start the development server
npm run dev
```

Open <http://localhost:3000> for the public page and <http://localhost:3000/login> for the admin.

### Supabase setup

Everything below works against a **hosted** Supabase project. Docker isn't needed.

1. Create a project in the Supabase dashboard.
2. **Project Settings → API**: copy the project URL, the publishable key and the secret key into `.env.local`.
3. Apply the database migrations (see [Database](#database) below).
4. Configure Supabase Auth and create the first admin by following [Authentication](#authentication) below.

### Environment variables

All variables are documented in [`.env.example`](.env.example).

| Variable                               | Exposed to browser | Required now | Purpose                                       |
| -------------------------------------- | ------------------ | ------------ | --------------------------------------------- |
| `NEXT_PUBLIC_SITE_URL`                 | yes                | no           | Canonical site URL for metadata               |
| `NEXT_PUBLIC_SUPABASE_URL`             | yes                | yes          | Supabase project URL                          |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | yes                | yes          | Publishable (or legacy anon) key, RLS-limited |
| `SUPABASE_SECRET_KEY`                  | **no**             | yes          | Secret (service role) key, bypasses RLS       |
| `ADMIN_EMAIL`                          | **no**             | yes          | The only account allowed into `/admin`        |
| `META_APP_SECRET`                      | **no**             | no           | Only for the older Next.js webhook route      |
| `META_WEBHOOK_VERIFY_TOKEN`            | **no**             | no           | Only for the older Next.js webhook route      |
| `CRON_SECRET`                          | **no**             | later        | Shared secret for scheduled job calls         |

The Instagram Edge Functions have their own secrets: see [`supabase/functions/.env.example`](supabase/functions/.env.example).

Env vars are validated with Zod when first used (see `src/lib/env/`), so `npm run build` works before any secrets are set. Server variables are read only through `src/lib/env/server.ts`, which imports `server-only`: importing it from a Client Component fails the build.

## Scripts

| Command                             | What it does                                      |
| ----------------------------------- | ------------------------------------------------- |
| `npm run dev`                       | Start the dev server                              |
| `npm run build` / `npm start`       | Production build and serve                        |
| `npm run lint` / `lint:fix`         | ESLint (Next.js core-web-vitals + TypeScript)     |
| `npm run typecheck`                 | Generate route types, then `tsc --noEmit`         |
| `npm run format` / `format:check`   | Prettier (with Tailwind class sorting)            |
| `npm test` / `test:watch`           | Vitest: unit, integration and database RLS tests  |
| `npm run check`                     | Lint, typecheck, tests and build. Run before push |
| `npm run supabase:push:dry-run`     | Show migrations that would be applied             |
| `npm run supabase:push`             | Apply pending migrations to the linked project    |
| `npm run supabase:types`            | Regenerate `src/types/database.ts`                |
| `npm run supabase:functions:deploy` | Deploy all Edge Functions                         |

## Project structure

```
.
├── src/
│   ├── app/
│   │   ├── (auth)/                  # login, forgot-password, reset-password, unauthorized
│   │   ├── auth/confirm/            # Password-reset email link handler
│   │   ├── (admin)/admin/           # Admin area, URLs under /admin/*
│   │   │   ├── dashboard/  products/  affiliate-links/
│   │   │   ├── instagram/  reels/  automations/  messages/
│   │   │   └── analytics/  earnings/  settings/  system-health/
│   │   ├── (public)/                # Link-in-bio home (/) and /data-deletion
│   │   ├── shop/                    # Public product catalogue (/shop)
│   │   ├── privacy/  terms/         # Legal pages required by Meta App Review
│   │   ├── api/
│   │   │   ├── health/              # Liveness probe
│   │   │   └── webhooks/instagram/  # Meta webhook (verification + signature check)
│   │   ├── layout.tsx               # Root layout, fonts, metadata, toaster
│   │   ├── error.tsx, global-error.tsx, not-found.tsx
│   │   └── globals.css              # Tailwind v4 + design tokens
│   ├── components/
│   │   ├── ui/                      # Primitives: Button, Input, Select, Card, Badge, FormField, ...
│   │   ├── layout/                  # Admin shell, public shell, nav, error view
│   │   ├── forms/                   # Login, forgot-password and reset-password forms
│   │   ├── analytics/  earnings/    # Charts (Recharts), date filter, commission forms
│   │   ├── dashboard/               # StatCard, HealthStatusList
│   │   ├── products/                # PriceTag, AffiliateNetworkBadge
│   │   ├── instagram/               # InstagramNotConnected
│   │   ├── automations/             # KeywordChips, TriggerBadge
│   │   └── providers/               # Client providers (Toaster)
│   ├── hooks/                       # useDebouncedValue, useMediaQuery, useCopyToClipboard
│   ├── lib/
│   │   ├── env/                     # Zod-validated env (client.ts public, server.ts secret)
│   │   ├── supabase/                # Browser, server, admin (service role) and proxy clients
│   │   ├── auth/                    # Data Access Layer (requireAdmin) and auth Server Actions
│   │   ├── meta/                    # Graph API config and webhook signature helpers
│   │   ├── api/                     # Route Handler response helpers
│   │   ├── validations/             # Zod schemas shared by forms and actions
│   │   ├── constants/               # Routes, navigation, site config, domain enums
│   │   └── utils/                   # cn, formatting (INR), pricing, keywords, slugs, URL/UTM
│   ├── services/                    # Server-only domain logic (system-health.service.ts, ...)
│   ├── types/                       # Database, domain, action result, common, Instagram types
│   └── proxy.ts                     # Session refresh and optimistic auth redirects
├── supabase/
│   ├── config.jsonc                 # Supabase CLI config (sign-ups disabled)
│   ├── seed.sql                     # DEVELOPMENT-only sample data (never for production)
│   ├── seeds/remove_dev_seed.sql    # Manual, transactional removal of the dev seed
│   ├── migrations/                  # SQL migrations
│   └── functions/                   # Edge Functions (Deno): _shared/, health/
├── tests/                           # unit/, integration/, db/ (PGlite RLS tests), support/
├── .env.example
└── next.config.ts
```

> **Admin URLs:** admin pages live in `(admin)/admin/…`, so their URLs are `/admin/dashboard`, `/admin/products` and so on. The `/admin` prefix keeps them apart from public pages such as `/shop`, and lets the proxy protect all of them with a single prefix check.
>
> **`config.jsonc`, not `config.toml`:** Supabase CLI v3 generates `config.jsonc`. TOML is the legacy format, and `supabase init --force` removes it. Keep only one config file.

### Admin pages

| Page            | URL                      | Status in this phase                                       |
| --------------- | ------------------------ | ---------------------------------------------------------- |
| Dashboard       | `/admin/dashboard`       | Current state, activity by period, setup checklist         |
| Products        | `/admin/products`        | Working: see Product management                            |
| Affiliate links | `/admin/affiliate-links` | Working: see Affiliate links                               |
| Instagram       | `/admin/instagram`       | Working: connect, status, disconnect and the test workflow |
| Reels           | `/admin/reels`           | Working: sync, search and link posts to products           |
| Automations     | `/admin/automations`     | Working: build, activate and reply to comments             |
| Webhook events  | `/admin/webhook-events`  | Working: masked event log inspection                     |
| Messages        | `/admin/messages`        | Working: filters, job inspection, safe retries & review    |
| Analytics       | `/admin/analytics`       | Rates, charts over time, top products, reels & CSV export  |
| Earnings        | `/admin/earnings`        | Commissions entered by hand or imported from CSV           |
| Audit logs      | `/admin/audit-logs`      | Filterable admin & system change trail                     |
| Settings        | `/admin/settings`        | Working: brand, defaults, WhatsApp channel, retention      |
| System health   | `/admin/system-health`   | Working: live DB, Cron, queue, token, Edge & storage check |

## Architecture notes

### Request protection

Admin requests pass three independent layers. Any one of them failing denies access:

1. **`src/proxy.ts`** (Next.js 16 renamed Middleware to Proxy). It refreshes the Supabase session cookie and redirects optimistically. It is a fast check only, not the security boundary.
2. **`src/lib/auth/dal.ts`**: `requireAdmin()` verifies the JWT with `supabase.auth.getClaims()`, checks the email against `ADMIN_EMAIL` and checks `profiles.role = 'admin'`. **Every admin page, Server Action and Route Handler that reads or writes private data must call `requireAdmin()`.** Layouts and pages render in parallel, so the layout's gate alone isn't enough.
3. **Row Level Security** in PostgreSQL, based on `profiles.role = 'admin'` (see [Database](#database)). Even a stolen session for a non-admin user reads nothing.

See [Authentication](#authentication) for the flows and setup.

### Cache Components

`cacheComponents` and `partialPrefetching` are enabled. Some consequences:

- Anything that reads `cookies()`, `headers()`, `searchParams` or uncached data must render inside `<Suspense>`. The admin layout does this, so admin pages stream into a prerendered shell.
- Public data (for example, published links) should be read with `"use cache"` plus `cacheTag()`, and the cache should be refreshed with `revalidateTag()`/`updateTag()` after admin edits.
- Don't export `runtime` or `dynamic` route segment config. Cache Components doesn't support them.
- `error.tsx` boundaries receive `{ error, retry }`.

### Supabase clients

| Client                   | Where                      | Key         | RLS                             |
| ------------------------ | -------------------------- | ----------- | ------------------------------- |
| `lib/supabase/client.ts` | Client Components          | publishable | enforced                        |
| `lib/supabase/server.ts` | Server Components, actions | publishable | enforced                        |
| `lib/supabase/public.ts` | Cached public reads        | publishable | anon: public RPC functions only |
| `lib/supabase/admin.ts`  | Webhooks and jobs only     | secret      | bypassed                        |

### Instagram and Meta

The integration uses only Meta's official **Instagram API with Instagram Login**. It **hasn't run against Meta yet**.

- [docs/deployment.md](docs/deployment.md): zero-cost Netlify + hosted Supabase deployment runbook, CLI commands, RLS/storage verification, monitoring, backup/recovery, and production checklist.
- [docs/instagram-integration.md](docs/instagram-integration.md): login, tokens, statuses, the daily job and every environment variable.
- [docs/instagram-poc.md](docs/instagram-poc.md): Meta's requirements, likely blockers, dashboard setup and the comment and reply test.
- [docs/instagram-webhook.md](docs/instagram-webhook.md): the webhook, its dashboard setup, statuses and deleting old events.
- [docs/automations.md](docs/automations.md): keywords, message variables and activation rules.
- [docs/instagram-sending.md](docs/instagram-sending.md): how a comment becomes a reply, every reason for not replying, the queue, retries and rate limits.
- [docs/analytics.md](docs/analytics.md): what every number means, counting shop clicks, and earnings.
- [docs/supabase-limits.md](docs/supabase-limits.md): what the free tier limits, project pausing and why there is no uptime guarantee.

| Edge Function              | Called by            | Does                                                 |
| -------------------------- | -------------------- | ---------------------------------------------------- |
| `instagram-connect`        | Admin                | Starts the login, fetches a reel, subscribes         |
| `instagram-account-status` | Admin                | Checks the connection with Meta                      |
| `refresh-instagram-token`  | Supabase Cron, admin | Extends the token; daily check                       |
| `instagram-disconnect`     | Admin                | Deletes the token and stops everything using it      |
| `instagram-callback`       | Instagram's login    | Exchanges the code and stores the account and token  |
| `instagram-webhook`        | Meta                 | Stores comments and messages, then starts the worker |
| `send-private-reply`       | Supabase Cron        | The same worker, when work is due: sends and retries |
| `instagram-test-reply`     | Admin                | Sends one fixed private reply to one real comment    |
| `sync-instagram-media`     | Admin                | Saves the details of every reel and post             |

Their logic is in `supabase/functions/_shared/instagram`. Automations can't be switched on until this workflow has succeeded (`DK020`).

`/api/webhooks/instagram` is an older Next.js route that checks signatures but **discards every event**. Don't use it as Meta's callback URL.

### Edge Functions and Cron

Edge Functions live in `supabase/functions` and run on Deno. They are excluded from the Next.js TypeScript and ESLint configs. `health` is a template that checks the `x-cron-secret` header. `supabase/config.jsonc` sets which functions need a Supabase JWT.

```bash
npx supabase secrets set CRON_SECRET=<same value as .env.local>
npx supabase functions deploy health
```

The Instagram jobs are scheduled with [one SQL call](docs/instagram-integration.md#schedule-the-jobs). To schedule another function, create a job that calls the function with the secret header, either from the dashboard (**Integrations → Cron**) or in SQL with `cron.schedule(...)` and `net.http_post(...)`. Store the secret in Supabase Vault instead of writing it into the job's SQL.

## Authentication

Supabase Auth with email and password. There is exactly one admin and **no public registration**.

### Flows

| Page / route       | What happens                                                                                                                                       |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/login`           | Email + password. A wrong password, an unknown email and a non-admin email all return the same message, so the admin address can't be discovered.  |
| `/forgot-password` | Always shows the same "check your email" message. An email is sent only for `ADMIN_EMAIL`. Supabase rate limits are shown to the user.             |
| `/auth/confirm`    | The link in the reset email. Verifies the token, signs the user in and sets a short-lived (15 min), httpOnly, HMAC-signed `dk_recovery` cookie.    |
| `/reset-password`  | Only works with a session **and** a valid recovery cookie. After the change, **all sessions on all devices are signed out** and you sign in again. |
| `/unauthorized`    | Shown to a signed-in user who isn't the admin, with a sign-out button.                                                                             |
| Logout             | Signs out this device and clears the session cookies.                                                                                              |

Sessions persist in Supabase SSR cookies, which the proxy refreshes on each request. When a session expires or is revoked, the user is sent to `/login?reason=session_expired` and returned to the page they were on after signing in (only `/admin/*` paths are accepted as a return target). Network failures and an unreachable Supabase show a retryable error instead of signing the user out.

### Supabase dashboard settings

1. **Authentication → Sign In / Providers → Email**: turn **off** _Allow new users to sign up_. (`supabase/config.jsonc` sets `enable_signup: false` for the local stack too.) Keep _Confirm email_ on.
2. **Authentication → URL Configuration**:
   - **Site URL**: your production URL, the same as `NEXT_PUBLIC_SITE_URL`.
   - **Redirect URLs**: add `https://<your-domain>/auth/confirm` and, for development, `http://localhost:3000/auth/confirm`.
3. **Authentication → Emails → Reset Password** (recommended): replace the link in the template with

   ```html
   <a
     href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/reset-password"
     >Reset password</a
   >
   ```

   The default template also works, but only when the email is opened in the same browser that requested it. The `token_hash` link works on any device.

4. **Authentication → Rate Limits**: the defaults are fine. Supabase's free tier email service sends only a few emails per hour; configure custom SMTP if you need more.

### Provisioning the first admin

Do this once, in the Supabase dashboard. Nothing in the app can create or promote an admin.

1. **Authentication → Users → Add user → Create new user**. Enter the admin email and a strong password (12+ characters with upper and lower case letters and a number; a password manager is best), and tick **Auto Confirm User**. A `profiles` row is created automatically with role `viewer`.
2. Set `ADMIN_EMAIL` to the same address in `.env.local` and on your host, then restart or redeploy.
3. Promote the user in **SQL Editor** (which runs as the database owner):

   ```sql
   update public.profiles
   set role = 'admin'
   where email = lower('you@example.com');
   ```

4. Verify. This should return exactly one row with `role = admin`:

   ```sql
   select p.id, p.email, p.role, u.email_confirmed_at
   from public.profiles p
   join auth.users u on u.id = p.id
   where p.role = 'admin';
   ```

5. Sign in at `/login`.

**Why this is safe:**

- New users always get role `viewer`. The role is never read from `user_metadata`, which users can edit themselves.
- The `authenticated` role can update only `full_name` and `avatar_url` on its own profile (column-level grants), and has no insert or delete. Nobody can change a role through the API, not even the admin. Only the SQL editor or the service role can.
- The service role key (`SUPABASE_SECRET_KEY`) is read only in `server-only` modules and is never sent to the browser.

**Changing the admin:** create the new user as above, promote them, update `ADMIN_EMAIL`, redeploy, then demote the old account:

```sql
update public.profiles set role = 'viewer' where email = lower('old@example.com');
```

Delete the old user in **Authentication → Users** if it is no longer needed. Demotion takes effect on the next request, because both the app and RLS read the role from the database rather than from the JWT.

**Locked out?** Use _Forgot password_, or in **Authentication → Users** choose **Send password recovery** for the admin user.

### Tests

`npm test` runs three layers with Vitest:

- `tests/unit`: validation, redirect safety, error mapping, recovery tokens and status resolution.
- `tests/integration`: the DAL, the auth Server Actions, the proxy and `/auth/confirm`, with Supabase and Next.js mocked.
- `tests/db`: every migration applied to an in-process Postgres ([PGlite](https://pglite.dev), no Docker) with Supabase's roles emulated. These check RLS for anonymous, viewer and admin users and that roles can't be escalated.

None of them needs a Supabase project or network access.

## Database

The schema is defined in versioned SQL files under `supabase/migrations/`. They are applied in filename order and must never be edited after they've been applied: add a new migration instead.

| Migration                             | Contents                                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------- |
| `…000000_foundation`                  | `set_updated_at()` trigger function                                                   |
| `…000100_profiles_and_admin`          | `private` schema, `profiles`, `private.is_admin()`, auth.users sync triggers          |
| `…000200_catalog`                     | `products`, `affiliate_links`                                                         |
| `…000300_instagram`                   | `instagram_accounts`, `private.instagram_tokens`, `instagram_reels`, `automations`    |
| `…000400_messaging`                   | `webhook_events`, `message_queue`, `message_logs`                                     |
| `…000500_analytics_settings_audit`    | `click_analytics`, `settings` (+ safe defaults), `audit_logs` + audit triggers        |
| `…000600_public_api`                  | `get_published_products()`, `get_published_product(slug)`                             |
| `…000700_storage`                     | `product-images` bucket and admin-only upload policies                                |
| `20261217…_product_images`            | Private bucket, `product_images`, `products.image_id`, storage policies, cleanup      |
| `20261218…_product_management`        | Product codes, lifecycle flags, price checks, search, duplicate, archive, delete      |
| `20261219…_affiliate_link_management` | Channel confirmations, verification, link search, send-queue and automation guards    |
| `20261220…_instagram_poc`             | OAuth states, connection functions, `instagram_test_replies`, automation switch guard |
| `20261221…_instagram_integration`     | Tokens in Vault, connection health, refresh and disconnect                            |
| `20261222…_instagram_media`           | Post details, product link, media sync, missing posts, search                         |
| `20261223…_webhook_receiver`          | Event statuses, storing and queueing in one step, claiming, retention                 |
| `20261224…_automation_builder`        | Keyword matching, conflicts, archive, activation rules                                |
| `20261225…_comment_processing`        | Reasons for every comment, one queued reply per comment                               |
| `20261226…_instagram_sending`         | Sending, unclear outcomes, retries, rate limits, request metadata                     |
| `20261227…_durable_message_queue`     | Job fields and statuses, leases, review, scheduled jobs, call counts                  |
| `20261228…_public_page`               | Switch and contact address for `/shop`, public search, lookup by product code         |
| `20261229…_analytics`                 | Reports, hourly counts, shop click counting, commissions. Drops `click_analytics`     |

### Applying migrations

None of these commands runs automatically. Always preview first.

**Option A: Supabase CLI (recommended)**

```bash
npx supabase login
npx supabase link --project-ref <your-project-ref>   # asks for the database password
npm run supabase:push:dry-run                         # lists what would be applied
npm run supabase:push                                 # applies pending migrations
npm run supabase:types                                # regenerates src/types/database.ts
```

`db push --remote` applies only migrations that aren't in the project's migration history yet. CLI v3 targets the local database unless `--remote` is given, and the npm scripts include it. It doesn't run `seed.sql` unless you pass `--include-seed`, which you shouldn't do on production.

**Option B: SQL Editor (no CLI)**

Open **SQL Editor** in the dashboard and run each file in `supabase/migrations/` **in filename order**, once each. This doesn't record migration history. If you switch to the CLI later, mark the files as applied with `npx supabase migration repair --remote --status applied <version>` so the CLI doesn't run them again.

**Verify:** sign in and open **System Health**. "Database migrations applied" calls the public catalogue function as an anonymous visitor would.

### Security model

- **RLS is enabled on every table.** Private tables allow access only when `private.is_admin()` is true, meaning the JWT's user has `profiles.role = 'admin'`.
- **Anonymous visitors have no table privileges at all** (`revoke all … from anon`). They can only call `get_public_page()`, `get_published_products()`, `get_published_product(code)` and `get_published_filters()`, and read images of published products (see [Product images](#product-images)). While the public page is off, these return no products or images. While it is on, they return active and published products only, with whitelisted columns, and links approved for the public page as `{retailer, network, url}`. Commission rates, original URLs, notes, unapproved links, customer data and logs are never exposed.
- **Instagram access tokens** are encrypted in Supabase Vault. `private.instagram_tokens` holds only a reference, and only service-role functions can read the token, so it can't reach the browser, even the admin's. The admin can read `instagram_accounts` but not change it.
- **Customer data** (`webhook_events`, `message_queue`, `message_logs`): only the service role (Edge Functions and server code) can insert. Admins can read and delete, which covers privacy and data-deletion requests. Analytics keeps only hourly totals, without anything about a visitor (`analytics_counts`).
- **Audit trail**: inserts, updates and deletes on profiles, products, links, Instagram accounts, automations, commissions and settings are recorded in `audit_logs` by a trigger. Admins can read the trail but nobody can edit it through the API.
- **Constraints enforce integrity.** A few examples:
  - Composite foreign keys guarantee an automation's affiliate link belongs to the same product.
  - Automation keywords are normalised and de-duplicated by a trigger.
  - A unique `idempotency_key` on `message_queue` prevents duplicate replies.
- **`SUPABASE_SECRET_KEY`** is used only in `src/lib/supabase/admin.ts` (server-only) and in Edge Functions.

Text columns with CHECK constraints appear as `string` in the generated types. `src/lib/constants/domain.ts` holds the allowed values as TypeScript unions, and comments there name the matching constraint, so keep both in sync.

### Development seed data

`supabase/seed.sql` contains **development-only** rows:

- product codes start with `DEV-`, names with `[DEV]`, and URLs use `example.com`;
- the Instagram account is `dealkhoj_dev` with fake numeric IDs and no token;
- there's no customer data.

- Local stack (Docker, optional): it runs automatically on `supabase db reset`.
- Hosted dev project: paste it into the SQL Editor if you want sample data.
- Production: don't load it. `db push` skips it by default.
- To remove it, `supabase/seeds/remove_dev_seed.sql` deletes only seeded rows inside a transaction that you commit manually.

### Product management

Admin pages: **Products** (list), **Add product**, product **details** and **Edit**.

**Lifecycle.** Three independent flags, and one derived from them:

| Column         | Meaning                                                                                                                                  |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `is_active`    | The product is in use (promotions, automations)                                                                                          |
| `is_published` | The admin wants it on the public page                                                                                                    |
| `archived_at`  | Retired. Archived products can't be published (`products_archived_not_published`)                                                        |
| `is_public`    | Generated: active **and** published **and** not archived. The only flag the public catalogue functions and the image storage policy read |

New products start active but unpublished. The migration set `is_published = is_active` on existing rows, so anything that was public stays public.

**Product codes** (`DK-0001`, `DK-0002`, …) are assigned by a trigger from the sequence `private.product_code_seq`, so two concurrent inserts can never get the same code. Codes the API supplies are ignored, codes never change after insert, and numbering continues past `DK-9999` without truncation. Trusted SQL (seeds, migrations, service role) may still insert an explicit code; the generator skips codes that are already taken.

**Prices are entered by hand, never live.** Every price stores `price_last_verified_at`, the day the admin checked it on the retailer's site (India time). A price can't be saved without that date (the trigger `private.guard_product_price()` checks this when a price is added or changed; older prices without a date can still be archived or given an image). Changing a price requires a new date. Admin screens show "Entered manually · last checked …" next to the price and flag checks older than 7 days. The discount appears only when both prices are valid, the price is above zero and below the MRP, and the discount rounds to at least 1%. The currency is always INR.

**Listing.** Search by name, code or slug; filter by category, status, retailer and price range; sort; paginate (24 per page); switch between table and grid. All of this lives in the URL and runs on the server through `search_products()` (`SECURITY INVOKER`, so RLS limits it to admins). Archived products are hidden unless the Archived or All status filter is chosen.

**Operations** (all atomic database functions that run with the admin's RLS):

| Operation | Behaviour                                                                                                                                                                                                                                         |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Duplicate | `duplicate_product(id)`: a new code, `<slug>-copy[-n]`, "Copy of …", inactive and unpublished, with copies of its affiliate links. Copied links are unverified with every channel off, and non-https links are skipped. The image isn't copied    |
| Archive   | `archive_product(id, pause)`: hides the product, makes it inactive and unpublished. The dialog first lists **active automations** using the product and offers to pause them in the same transaction                                              |
| Restore   | `restore_product(id)`: un-archives as inactive and unpublished, so going public again is deliberate                                                                                                                                               |
| Delete    | `delete_product(id)`: only for archived products, and refused while any automation uses it (`DK002`) or it has click history (`DK003`), so analytics are never erased. Deletes its links and image rows, and the app then deletes the image files |

### Affiliate links

Admin pages: **Affiliate links** (list), **Add link** and **Edit**. Each product's details page also lists its links. A product can have any number of links, from different retailers or several from one.

**Links are entered by hand.** Generate them on the affiliate platform and paste them in. DealKhoj doesn't generate links, call a retailer, or scrape Amazon or Flipkart, and it saves URLs exactly as pasted, so tracking parameters are never changed.

| Field    | Supported values                                                                                          |
| -------- | --------------------------------------------------------------------------------------------------------- |
| Retailer | Amazon, Flipkart                                                                                          |
| Network  | EarnKaro, Amazon Associates (Amazon only), Flipkart Affiliate (Flipkart only), Other                      |
| Channels | Instagram bio, Instagram story, Instagram DM, WhatsApp, Telegram, public product page                     |
| Verified | Not verified, Verified, Not working. The last two need the date you checked, and a changed link resets it |

Links that already use another retailer or network keep it until you change it.

**URL checks.** Only `https://` links are accepted: no other protocol, no username or password, no spaces or backslashes. The form (`link-checks.ts`) and a database trigger both check this. The original URL must be on the retailer's site. Missing affiliate tracking, such as an Amazon link without `tag=`, is only a warning.

**Channels are off until confirmed.** To turn one on, the admin confirms that the affiliate program's current terms permit it. `channel_approvals` stores who confirmed it and when, and the constraint `affiliate_links_channels_approved` refuses a channel without that record. Changing the retailer or network clears every confirmation. DealKhoj can't check the terms itself.

`private.affiliate_link_allowed(link, channel)` is the single rule: the link is active, isn't marked as not working, and is approved for the channel. The database applies it in three places:

- The public catalogue returns only links approved for the public product page.
- An automation can't be enabled unless its link is approved for Instagram DM (`DK010`), and can't put a link in a public comment (`DK011`).
- Waiting replies are cancelled as soon as their link is no longer allowed. `claim_message_jobs()` and `begin_message_send()` check it again.

Nothing sends to Instagram bio, stories, WhatsApp or Telegram yet. A future sender must call the same function first.

> **Upgrading:** the migration switches off every channel on existing links, because the old default allowed them without confirmation. Links leave the public page, and automations stop sending, until you confirm their channels. The old values remain in `audit_logs`.

**Warnings** appear in the list, on the product page and partly in the form: unknown commission, a price never checked or last checked more than 7 days ago, an unverified link, no approved channel, and missing tracking.

### Product images

Admins manage a product's image at **Products → (product) → Product image**: drag and drop or browse, preview, optional in-browser optimization, upload with progress and cancel, replace, and remove. Before uploading, the admin must confirm they own the image or are authorised to use it; the confirmation is stored on the row (`rights_confirmed`, `uploaded_by`).

**Rules**

| Rule         | Value                                                                                                                                                                     |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Types        | JPEG, PNG, WebP. Checked from the file's bytes (magic numbers), not its name or MIME type                                                                                 |
| Size         | `NEXT_PUBLIC_PRODUCT_IMAGE_MAX_MB` (default 5). The bucket's own limit (5 MB) is a hard cap                                                                               |
| Dimensions   | 50 to 8000 px per side, at most 40 megapixels                                                                                                                             |
| Storage path | `products/<product id>/<image id>.<ext>`, derived by the database, so never colliding                                                                                     |
| Optimization | Optional, in the browser: longest edge ≤ 2000 px, WebP (JPEG/PNG where the browser can't encode WebP, e.g. Safari), metadata such as GPS stripped. Used only when smaller |

To allow files above 5 MB, raise `file_size_limit` on the bucket in a new migration, then the env var.

**Upload flow**

1. The Server Action `startProductImageUpload` checks the admin session, inserts a `pending` row in `product_images` and gets a signed upload URL for its path (valid 2 hours).
2. The browser uploads straight to Supabase Storage with that URL. File bytes never pass through Next.js, so Server Action and host body-size limits don't apply, and progress is real.
3. `completeProductImageUpload` downloads the stored file and checks its real type (it must match the reserved type), size and dimensions. If it fails, the row and file are deleted and the admin sees why. If it passes, the **service role** marks the row `ready`; the admin's own session then sets `products.image_id`, and the image it replaced is deleted.
4. If the upload fails or is cancelled, the browser calls `cancelProductImageUpload`, which deletes the pending row and any partial file.

**Storage policies** (bucket `product-images`, private)

| Operation | Who                  | Allowed when                                                                                                        |
| --------- | -------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Read      | anyone (anon, users) | the file is the `ready`, current image of a product that is public (`is_public`)                                    |
| Read      | admins               | always (previews of drafts and pending uploads use 1-hour signed URLs)                                              |
| Upload    | admins               | a `pending` `product_images` row has reserved that exact name                                                       |
| Update    | nobody               | never: no overwrite, upsert or move. Replacing uploads a new file and deletes the old one                           |
| Delete    | admins               | no product (active **or** draft) uses the file. The `product_images` row is protected the same way by a foreign key |

Other database rules: only `service_role` can mark an image `ready`, so the byte check can't be skipped; a product can only point at a `ready` image of its own (composite foreign key + trigger); a row's product, type, uploader and path never change, and `ready` never goes back to `pending`; uploads, replacements and removals are recorded in `audit_logs`.

**Public delivery.** Images are served by `/media/product-images/<path>`, which downloads with the anonymous role, so the read policy decides. Drafts, replaced images, pending uploads and made-up paths return 404. Responses are cached for 5 minutes (browser, CDN and the Next.js optimizer: `images.minimumCacheTTL = 300`), so an unpublished product's image stops being served within about 5 minutes. `get_published_products()` and `get_published_product()` return `image_path`; render it with `<ProductImage>` (`src/components/products/product-image.tsx`), which uses Next.js Image Optimization through `images.localPatterns`. On a host or plan without image optimization, or when over its quota, set `IMAGE_OPTIMIZATION=off` and images are served as uploaded. The old external `products.image_url` is not shown publicly, because nobody confirmed the rights to those images.

**Failed uploads and orphaned files.** Interrupted uploads are cleaned up immediately where possible. Anything left over (a closed tab, a crash between steps, a deleted product's files) is removed by `/api/cron/product-images-cleanup`, which deletes, after 24 hours: `pending` rows, `ready` images no product uses, and files without a row. A row is deleted before its file, and only if no product uses it. Schedule it with `Authorization: Bearer $CRON_SECRET`, for example daily:

- Vercel Cron: add `{ "crons": [{ "path": "/api/cron/product-images-cleanup", "schedule": "0 3 * * *" }] }` to `vercel.json` (Vercel sends `CRON_SECRET` automatically).
- Supabase Cron + `pg_net`: `select net.http_post(url := 'https://<site>/api/cron/product-images-cleanup', headers := jsonb_build_object('Authorization', 'Bearer <CRON_SECRET>'));`

**After applying the migration**, run `npm run supabase:types` (the committed types were updated by hand to match). Images previously uploaded to the formerly public bucket are no longer public; re-upload them through the product page.

### Public product page

`/shop` and `/shop/<product code>` are optional and **off by default**. There is no cart, checkout, payment, customer account or stock: people buy on the retailer's site.

**Switching it on:** Settings → Public product page. The database refuses until

- a published product has a link approved for the public product page (`DK040`), and
- a contact email is set (`DK041`). It appears in the footer and the privacy policy.

The admin then confirms, for each affiliate program whose links would be shown, that its current terms permit this website. DealKhoj can't check the terms itself. Before the first launch:

- Read the current terms of each program, and register the site's address with the program if it requires that.
- **Amazon:** its [operating agreement](https://affiliate-program.amazon.in/help/operating/agreement/) requires a fixed disclosure sentence, which the page shows whenever an Amazon Associates link is listed. Amazon also limits how other sites may show its prices and images. Confirm that prices entered by hand are permitted, or leave the price empty: the page then says "See the price at the retailer".
- Have the privacy policy reviewed, and replace the placeholder text in `/terms` and `/data-deletion`.

**Switching it off** hides every product, link and product image. The header link and the sitemap entries go too, and both routes show "Page not found" with `noindex`. (The HTTP status stays 200, because Next.js has already started streaming the page.) The database enforces the switch. Pages cached by another server instance can stay visible for up to 5 minutes.

**What is shown:** products that are active, published and not archived, newest first. A product without an approved link is listed without a button. If a retailer has several approved links, the button uses a verified one first, then the newest.

**Links** go straight to the affiliate URL exactly as it was pasted: no redirect and no added parameters. Clicks are counted only if you switch that on, and the links stay the same ([how](docs/analytics.md#counting-shop-clicks)). They are marked `rel="sponsored nofollow noopener"`. Don't add `noreferrer`: Amazon forbids hiding the site a click came from.

## Design system

Tailwind CSS only, with no component library. Tokens are defined in `src/app/globals.css` (light theme):

| Token                                     | Value                | Use                                   |
| ----------------------------------------- | -------------------- | ------------------------------------- |
| `brand`                                   | Royal Blue `#2563EB` | Primary actions, active nav, focus    |
| `accent`                                  | Orange `#F97316`     | Secondary highlights, logo accent     |
| `accent-strong`                           | `#C2410C`            | Orange text (meets contrast on white) |
| `success` / `warning` / `danger` / `info` | semantic             | Status badges and states              |

White text on `#F97316` is only 2.8:1, so filled orange buttons (`variant="accent"`) use dark text.

### Admin shell (`src/components/layout`)

- **Sidebar**: on desktop it collapses to icons (the state persists in `localStorage`), and collapsed items show tooltips. Logout is at the bottom.
- **Mobile drawer**: a native `<dialog>` with focus trapping. It closes on Esc, on a backdrop click, or when you navigate.
- **Header**: page title with breadcrumbs, an Instagram status pill, the notification area and the profile dropdown. The pill never says "Connected" until the Graph API connection is verified. It shows _Disconnected_ or _Not verified_ instead.
- **`PageContainer` / `PageSection`**: the standard page wrapper and titled card section.

### UI components (`src/components/ui`)

Button, Input, Select, Textarea, Modal, ConfirmDialog, Drawer, DataTable, Pagination, SearchInput, FilterDropdown, DropdownMenu, Popover, StatusBadge, Badge, Skeleton (and the `TableSkeleton`, `CardSkeleton` and `SkeletonText` variants), EmptyState, ErrorState, Tooltip, Switch, Tabs, Breadcrumbs, Card, FormField.

Accessibility rules followed:

- Modals and drawers use the native `<dialog>` element, which handles focus trapping, inert backgrounds and Esc.
- Menus follow the WAI-ARIA menu pattern (arrow keys, Home/End, Esc returns focus to the trigger).
- Tabs use roving tabindex.
- Switch uses `role="switch"`.
- Sortable table headers set `aria-sort`.
- Admin pages include a skip link, and motion is reduced when the user asks for it.

Because Cache Components keeps hidden routes mounted with `<Activity>`, transient UI resets when its route is hidden (`useResetOnHide`, `useNativeDialog`), and element IDs come from `useId`.

**Placeholder data policy:** unbuilt modules show a marked empty or disconnected state (`StatusBadge status="empty" | "disconnected"`). They never show sample numbers.

## Conventions

- Server Actions return `ActionResult<T>` (`src/types/action.ts`) for expected failures instead of throwing.
- Validate every input with a Zod schema from `src/lib/validations`, and use the same schema on the client (React Hook Form) and on the server.
- Use semantic colour classes (`bg-surface`, `text-muted`, `bg-brand` ...) from `globals.css` instead of raw palette colours.
- Design mobile-first: base styles target phones, and `sm:`/`lg:` add larger layouts.
- Internal paths come from `src/lib/constants/routes.ts`.
- Put domain logic in `src/services/*.service.ts` (server-only), not in pages or components.
- Never put a secret in a `NEXT_PUBLIC_` variable.

## Deployment

Follow the complete production runbook in [`docs/deployment.md`](docs/deployment.md).

- **Recommended zero-cost hosting:** **Netlify Free** (explicitly permits commercial affiliate marketing use, automatic HTTPS, zero-config Next.js 16 support via `netlify.toml`) + **Hosted Supabase Free** (PostgreSQL + RLS + Vault, Storage, Edge Functions, `pg_cron`). *(Do not use Vercel Hobby for commercial affiliate sites.)*
- **Legal & Meta URLs:** `/privacy`, `/terms`, and `/data-deletion` are implemented for live HTTPS deployment.
- **Pre-deploy verification:** Run `npm run lint`, `npm run typecheck`, `npm test`, and a production `next build` (`npm run build` on Linux/CI, or `npx next build --webpack` on restricted Windows loopbacks). Do not declare production readiness until live Meta OAuth, webhooks, App Review, and the 13-step live end-to-end checklist in `docs/deployment.md` pass.
