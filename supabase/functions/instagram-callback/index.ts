// Public: Instagram redirects the admin's browser here after the login.
// Deploy: npm run supabase:functions:deploy (JWT setting: supabase/config.jsonc)
import { serve } from "../_shared/instagram/serve.ts";
import { handleCallback } from "../_shared/instagram/callback.ts";

serve("instagram-callback", handleCallback);
