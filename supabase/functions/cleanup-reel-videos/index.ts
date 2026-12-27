// Hourly Cron job (only called when eligible rows exist): deletes temporary Cloudinary
// reel videos 24 hours after verified successful publication (or on cancel / abandoned upload).
import { createClient } from "npm:@supabase/supabase-js@2";

import {
  cleanupReelVideos,
  type CleanupCandidate,
  type CleanupDb,
} from "../_shared/instagram/cleanup-videos.ts";
import { failure, reply, requireCron, AppError } from "../_shared/instagram/http.ts";
import type { CloudinaryEnv } from "../_shared/instagram/publish-reels.ts";
import { serve } from "../_shared/instagram/serve.ts";

function readCloudinaryEnv(): CloudinaryEnv | null {
  const cloudName = Deno.env.get("CLOUDINARY_CLOUD_NAME")?.trim() ?? "";
  const apiKey = Deno.env.get("CLOUDINARY_API_KEY")?.trim() ?? "";
  const apiSecret = Deno.env.get("CLOUDINARY_API_SECRET")?.trim() ?? "";
  if (!cloudName || !apiKey || !apiSecret) return null;
  return { cloudName, apiKey, apiSecret };
}

function createCleanupClient() {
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

  const cleanupDb: CleanupDb = {
    async listCandidates(limit = 10) {
      return (check(
        "list cleanup videos",
        await db.rpc("list_cloudinary_videos_for_cleanup", { p_limit: limit }),
      ) ?? []) as CleanupCandidate[];
    },
    async recordResult(id, deleted, error) {
      check(
        "record cleanup result",
        await db.rpc("record_cloudinary_video_cleanup", {
          p_id: id,
          p_deleted: deleted,
          p_error: error ?? null,
        }),
      );
    },
  };

  async function readRetentionHours(): Promise<number> {
    const { data } = await db
      .from("settings")
      .select("value")
      .eq("key", "studio.retention_hours")
      .maybeSingle();
    const raw = Number(data?.value);
    return Number.isInteger(raw) && raw >= 24 ? raw : 24;
  }

  return { cleanupDb, readRetentionHours };
}

serve("cleanup-reel-videos", async (request, deps) => {
  try {
    requireCron(request, deps);
    const cloudinary = readCloudinaryEnv();
    if (!cloudinary) {
      throw new AppError(
        503,
        "Cloudinary Edge Function secrets are missing (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET)",
      );
    }
    const { cleanupDb, readRetentionHours } = createCleanupClient();
    const retentionHours = await readRetentionHours();
    const result = await cleanupReelVideos(
      deps.now(),
      cleanupDb,
      cloudinary,
      fetch,
      retentionHours,
    );
    return reply({ ok: true, data: result });
  } catch (error) {
    return failure(error);
  }
});
