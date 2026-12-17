// Supabase Cron (x-cron-secret) or the admin: extend the token.
// Deploy: npm run supabase:functions:deploy (JWT setting: supabase/config.jsonc)
import { serve } from "../_shared/instagram/serve.ts";
import { handleRefreshToken } from "../_shared/instagram/refresh-token.ts";

serve("refresh-instagram-token", handleRefreshToken);
