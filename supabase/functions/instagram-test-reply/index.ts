// Admin only: send one private reply to one real comment.
// Deploy: npm run supabase:functions:deploy (JWT setting: supabase/config.jsonc)
import { serve } from "../_shared/instagram/serve.ts";
import { handleTestReply } from "../_shared/instagram/test-reply.ts";

serve("instagram-test-reply", handleTestReply);
