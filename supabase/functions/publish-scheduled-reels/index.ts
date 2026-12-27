// Advances due scheduled Reels (create container -> poll status -> publish -> activate automation).
// Called every minute by pg_cron (only when work is due) or by admin for Publish Now / Quota.
import { createClient } from "npm:@supabase/supabase-js@2";

import {
  handlePublishScheduledReels,
  type CloudinaryEnv,
  type PublishDb,
  type ScheduledReelRow,
} from "../_shared/instagram/publish-reels.ts";
import { serve } from "../_shared/instagram/serve.ts";

function readCloudinaryEnv(): CloudinaryEnv | null {
  const cloudName = Deno.env.get("CLOUDINARY_CLOUD_NAME")?.trim() ?? "";
  const apiKey = Deno.env.get("CLOUDINARY_API_KEY")?.trim() ?? "";
  const apiSecret = Deno.env.get("CLOUDINARY_API_SECRET")?.trim() ?? "";
  if (!cloudName || !apiKey || !apiSecret) return null;
  return { cloudName, apiKey, apiSecret };
}

function createPublishDb(): PublishDb {
  const url = Deno.env.get("SUPABASE_URL")!.trim().replace(/\/+$/, "");
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const secretKey =
    (keys && JSON.parse(keys).default) || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!.trim();
  const db = createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  const check = <T>(step: string, res: { data: T; error: { message: string } | null }): T => {
    if (res.error) throw new Error(`Database: ${step}: ${res.error.message}`);
    return res.data;
  };

  return {
    async claimDueReels(limit = 3) {
      return (check(
        "claim scheduled reels",
        await db.rpc("claim_scheduled_reels", { p_limit: limit }),
      ) ?? []) as ScheduledReelRow[];
    },
    async getReelById(id) {
      return check(
        "load scheduled reel",
        await db.from("scheduled_reels").select("*").eq("id", id).maybeSingle(),
      ) as ScheduledReelRow | null;
    },
    async updateReel(id, patch) {
      check(
        "update scheduled reel",
        await db.from("scheduled_reels").update(patch).eq("id", id),
      );
    },
    async beginPublish(id, attempt) {
      return (
        check(
          "begin reel publish",
          await db.rpc("begin_reel_publish", { p_id: id, p_attempt: attempt }),
        ) === true
      );
    },
    async recordPublished(input) {
      const rows = check(
        "record reel published",
        await db.rpc("record_reel_published", {
          p_scheduled_reel_id: input.scheduledReelId,
          p_ig_media_id: input.igMediaId,
          p_permalink: input.permalink,
          p_published_at: input.publishedAt,
          p_caption: input.caption,
          p_verified: input.verified,
        }),
      );
      return rows[0];
    },
    async log(id, step, status, message, details) {
      check(
        "log reel event",
        await db.rpc("record_reel_publish_log", {
          p_scheduled_reel_id: id,
          p_step: step,
          p_status: status,
          p_message: message,
          p_details: details ?? null,
        }),
      );
    },
  };
}

serve("publish-scheduled-reels", (request, deps) =>
  handlePublishScheduledReels(request, deps, createPublishDb(), readCloudinaryEnv()),
);
