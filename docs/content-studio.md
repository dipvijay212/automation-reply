# DealKhoj Content Studio

Instagram Reel bulk upload, scheduling, automatic publishing, comment-to-DM auto-activation, and 24-hour Cloudinary cleanup — built inside the existing DealKhoj application using Next.js, Supabase, Cloudinary Free, and Meta Unified Login (`graph.facebook.com/v27.0`).

No AI features and no paid third-party automation services.

---

## Verified Live Permissions (Read-Only Check)

- **Supabase `public.instagram_accounts`**: Active account (`health: "ok"`, `token_expires_at: null` non-expiring System User token in Vault).
- **Granted Unified Login Scopes**: `instagram_basic`, `instagram_manage_comments`, `instagram_manage_messages`, **`instagram_content_publish`**, `ads_management`, `ads_read`, `public_profile`.
- **Publishing Quota Endpoint**: `GET /v27.0/{ig-user-id}/content_publishing_limit` returned HTTP `200` (`0 / 100` used per rolling 24 hours).

---

## Architecture & State Machine

1. **Upload (Browser → Cloudinary Direct XHR)**:
   - Admin selects multiple MP4/MOV files on `/admin/studio/upload`.
   - Browser inspects duration, resolution, aspect ratio, and size locally (`<= 100 MB`).
   - Next.js Server Action reserves a `scheduled_reels` row (`status = 'uploading'`) and issues short-lived signed upload fields (`type: 'authenticated'`).
   - Browser POSTs directly to Cloudinary `/video/upload` with live progress, abort, and per-file retry.
   - Server verifies the uploaded asset via Cloudinary Admin API and marks it `draft`.
2. **Configure & Schedule (`/admin/studio` & `/admin/studio/[id]`)**:
   - Manual scheduling in **Asia/Kolkata (IST)** or **automatic bulk scheduling** across configurable daily slots (`10:00`, `14:00`, `19:00`, max `3`/day).
   - Month, Week, and Day calendar views in IST.
   - Reuse existing affiliate product/link validation and `checkAutomation()` before scheduling.
3. **Publish Worker (`publish-scheduled-reels` Edge Function)**:
   - Runs non-blockingly one step per invocation (never sleeps waiting for Meta transcoding):
     `scheduled` → `creating_container` → `processing` (1-min polling, 30-min cap) → quota check → `publishing` → `published`.
   - **Duplicate Prevention**: Atomic `FOR UPDATE SKIP LOCKED` lease, persisted `ig_container_id`, `begin_reel_publish()` lock before `media_publish`, and `unknown` reconciliation checking `GET /{container_id}?fields=status_code` on unclear responses.
   - **Missed Schedule Safety**: Reels overdue past `studio.missed_window_hours` (default `6h`) are held as `failed` (`missed_schedule_window`) for manual review instead of burst-publishing.
   - **Post-Publish Automation**: `record_reel_published()` atomically upserts `public.instagram_reels` (immediately picked up by `poll-instagram-comments` and webhooks) and creates/activates `public.automations`. If a guard blocks activation, the Reel stays `published` and **Retry automation only** retries strictly automation activation without ever republishing.
4. **Strict Cleanup (`cleanup-reel-videos` Edge Function)**:
   - Auto-cleanup deletes **only** verified `published` videos past `published_at + retention_hours` (minimum **24 hours**) and never deletes assets referenced by any other active job.
   - Draft, scheduled, processing, failed, and unknown videos are **never** auto-deleted.
   - Cancelled and abandoned uploads require **explicit admin confirmation** under **Content Studio → Cleanup Queue**.
   - Instagram media IDs, permalinks, captions, product mappings, automations, and `reel_publish_logs` are preserved permanently.

---

## Default Studio Settings (`public.settings`)

| Key | Default | Description |
| --- | --- | --- |
| `studio.enabled` | `true` | Global pause/resume switch for automatic publishing |
| `studio.daily_slots` | `["10:00","14:00","19:00"]` | Daily auto-schedule slots in `Asia/Kolkata` |
| `studio.max_daily_reels` | `3` | Maximum auto-scheduled Reels per day |
| `studio.retention_hours` | `24` | Cloudinary staging retention post-publish (min `24`) |
| `studio.missed_window_hours` | `6` | Hold Reels missed longer than this for review |
| `studio.max_retries` | `5` | Default retry attempts per Reel |

---

## Environment Variables

### Next.js (`.env.local` / Netlify)
Existing variables are reused with no changes:
- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `ADMIN_EMAIL`
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, optional `CLOUDINARY_FOLDER`

### Supabase Edge Functions (`supabase/functions/.env`)
Add the Cloudinary variables so `publish-scheduled-reels` and `cleanup-reel-videos` can sign delivery URLs and destroy expired staging videos:
- `CLOUDINARY_CLOUD_NAME`
- `CLOUDINARY_API_KEY`
- `CLOUDINARY_API_SECRET`
- `CLOUDINARY_FOLDER` (optional; must match Next.js)

---

## Deployment Instructions (Manual Approval Required for Cron)

```powershell
Set-Location c:\dipvijay\automation-reply\automation-reply

# 1. Push non-destructive migrations
npm run supabase:push:dry-run
npm run supabase:push

# 2. Set Edge Function secrets (after adding CLOUDINARY_* to supabase/functions/.env)
npx supabase secrets set --env-file supabase/functions/.env

# 3. Deploy new Edge Functions (JWT config already set in supabase/config.jsonc)
npx supabase functions deploy publish-scheduled-reels
npx supabase functions deploy cleanup-reel-videos
```

### Cron Activation (Do NOT run until live testing is approved)
`private.schedule_jobs()` intentionally keeps **only** the 4 existing jobs so Studio Cron is **not** turned on automatically. After live testing is approved, enable the Studio Cron jobs in Supabase SQL Editor:

```sql
select private.schedule_studio_jobs();
```

### Rollback
1. Immediately pause without removing jobs: click **Pause all** on `/admin/studio` (sets `studio.enabled = false`).
2. Unschedule Studio Cron jobs completely:
   ```sql
   select private.unschedule_studio_jobs();
   ```
3. Existing Instagram reels, automations, and comment-to-DM replies continue unaffected.

---

## Manual Live Testing Checklist

1. Open `/admin/studio` → verify **Publisher active**, live DB counts, and click **Check quota** (`0 / 100`).
2. Upload 1 short 9:16 MP4 (`1080×1920`, H.264/AAC, 5–10 MB) at `/admin/studio/upload`. Confirm progress bar, verification, and draft creation.
3. Open the draft → verify the signed `<video>` preview loads cleanly from Cloudinary (`Content-Type: video/mp4`).
4. Assign caption, hashtags, a test affiliate product, DM-approved link, and enable **Auto-activate comment-to-DM automation**.
5. Confirm you are ready to publish a real Reel, then click **Publish now** (advances one step; click again after ~1 min or invoke `publish-scheduled-reels` once processing finishes).
6. Verify the published Reel appears in Instagram, `/admin/reels`, and has an active automation in `/admin/automations`.
7. After **24+ hours**, confirm the video appears in `list_cloudinary_videos_for_cleanup(10)`, approve enabling `private.schedule_studio_jobs()`, and verify `cloudinary_deleted_at` is set while `ig_media_id`, `permalink`, and automation remain permanently intact.
