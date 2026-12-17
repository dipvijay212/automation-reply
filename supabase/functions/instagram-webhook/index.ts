// Public: Meta's webhook, authenticated by its signature.
// Deploy: npm run supabase:functions:deploy (JWT setting: supabase/config.jsonc)
import { serve } from "../_shared/instagram/serve.ts";
import { handleWebhook } from "../_shared/instagram/webhook.ts";

serve("instagram-webhook", handleWebhook);
