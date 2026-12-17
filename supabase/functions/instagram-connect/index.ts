// Admin only: start the Instagram login, fetch a reel, subscribe.
// Deploy: npm run supabase:functions:deploy (JWT setting: supabase/config.jsonc)
import { serve } from "../_shared/instagram/serve.ts";
import { handleConnect } from "../_shared/instagram/connect.ts";

serve("instagram-connect", handleConnect);
