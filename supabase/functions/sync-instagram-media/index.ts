// Admin only: read the account's posts from Meta into instagram_reels.
// Deploy: npm run supabase:functions:deploy (JWT setting: supabase/config.jsonc)
import { serve } from "../_shared/instagram/serve.ts";
import { handleSyncMedia } from "../_shared/instagram/sync-media.ts";

serve("sync-instagram-media", handleSyncMedia);
