import { failure, reply, requireCron } from "./http.ts";
import { logStep } from "./log.ts";
import { processComments } from "./process-comments.ts";
import { sendMessages } from "./send-messages.ts";
import type { Deps } from "./types.ts";

/** Well inside the function's time limit; the next run continues. */
const MAX_DURATION = 50 * 1000;

/**
 * Handles waiting comments, then sends what is due. Never throws: it also runs
 * in the background, where nobody would catch it.
 */
export async function runWorker(deps: Deps) {
  const until = deps.now().getTime() + MAX_DURATION;
  const done = { comments: 0, messages: 0, ok: true };
  try {
    done.comments = await processComments(deps, until);
    done.messages = await sendMessages(deps, until);
  } catch (error) {
    done.ok = false;
    logStep("worker_error", { error: error instanceof Error ? error.message : "unknown" }, "error");
  }
  return done;
}

/**
 * POST with x-cron-secret, from private.run_message_worker() in the database, which
 * Cron runs every minute and which calls only when work is due. The webhook
 * starts the same worker at once; this one does retries and recovery.
 */
export async function handleSendPrivateReply(request: Request, deps: Deps): Promise<Response> {
  try {
    requireCron(request, deps);
    const { ok, ...data } = await runWorker(deps);
    return ok
      ? reply({ ok: true, data })
      : reply({ ok: false, error: "The worker stopped. Check the function logs." }, 500);
  } catch (error) {
    return failure(error);
  }
}
