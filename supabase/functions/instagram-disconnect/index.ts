// Admin only: delete the token and stop everything that uses it.
// Deploy: npm run supabase:functions:deploy (JWT setting: supabase/config.jsonc)
import { serve } from "../_shared/instagram/serve.ts";
import { handleDisconnect } from "../_shared/instagram/disconnect.ts";

serve("instagram-disconnect", handleDisconnect);
