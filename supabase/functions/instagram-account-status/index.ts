// Admin only: check with Meta whether the connection still works.
// Deploy: npm run supabase:functions:deploy (JWT setting: supabase/config.jsonc)
import { serve } from "../_shared/instagram/serve.ts";
import { handleAccountStatus } from "../_shared/instagram/account-status.ts";

serve("instagram-account-status", handleAccountStatus);
