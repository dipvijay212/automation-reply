// Supabase Cron (x-cron-secret), every 2 minutes: read new comments without webhooks.
// Deploy: npm run supabase:functions:deploy (JWT setting: supabase/config.jsonc)
import { handlePollComments } from "../_shared/instagram/poll-comments.ts";
import { serve } from "../_shared/instagram/serve.ts";

serve("poll-instagram-comments", handlePollComments);
