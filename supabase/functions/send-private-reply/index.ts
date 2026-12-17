// Supabase Cron (x-cron-secret), when work is due: answer comments and send replies.
// Deploy: npm run supabase:functions:deploy (JWT setting: supabase/config.jsonc)
import { serve } from "../_shared/instagram/serve.ts";
import { handleSendPrivateReply } from "../_shared/instagram/worker.ts";

serve("send-private-reply", handleSendPrivateReply);
