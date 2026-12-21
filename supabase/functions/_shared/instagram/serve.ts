import { createMetaClient } from "./meta.ts";
import { parseSiteUrl } from "./site-url.ts";
import { createStore } from "./store.ts";
import type { Deps } from "./types.ts";

// Provided by Supabase's Edge Runtime, missing when run with plain Deno.
declare const EdgeRuntime: { waitUntil(work: Promise<unknown>): void } | undefined;

function env(name: string): string {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error(`Missing secret ${name}`);
  return value;
}

function optionalEnv(name: string): string | null {
  const value = Deno.env.get(name)?.trim();
  return value || null;
}

/** SUPABASE_* values are provided by the platform; the rest are secrets you set. */
function createDeps(): Deps {
  const supabaseUrl = env("SUPABASE_URL").replace(/\/+$/, "");
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const secretKey = (keys && JSON.parse(keys).default) || env("SUPABASE_SERVICE_ROLE_KEY");
  const version = Deno.env.get("META_GRAPH_API_VERSION")?.trim() || "v27.0";
  if (!/^v\d+\.\d+$/.test(version)) throw new Error("META_GRAPH_API_VERSION must look like v27.0");

  const metaAppId = env("META_APP_ID");
  const metaAppSecret = env("META_APP_SECRET");

  return {
    store: createStore(supabaseUrl, secretKey),
    meta: createMetaClient({
      appId: metaAppId,
      appSecret: metaAppSecret,
      configId: optionalEnv("META_CONFIGURATION_ID"),
      version,
      fetch,
    }),
    config: {
      webhookSecrets: [{ name: "META_APP_SECRET", value: metaAppSecret }],
      verifyToken: env("META_WEBHOOK_VERIFY_TOKEN"),
      siteUrl: parseSiteUrl(env("SITE_URL")),
      cronSecret: optionalEnv("CRON_SECRET"),
      redirectUri: `${supabaseUrl}/functions/v1/instagram-callback`,
      systemUser: {
        igAccountId: optionalEnv("INSTAGRAM_ACCOUNT_ID"),
        accessToken: optionalEnv("INSTAGRAM_ACCESS_TOKEN"),
      },
    },
    now: () => new Date(),
    background: (work) => {
      if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(work);
    },
  };
}

/** `name` is the function's folder; its calls are counted under it. */
export function serve(name: string, handler: (request: Request, deps: Deps) => Promise<Response>) {
  Deno.serve(async (request) => {
    let deps: Deps | null = null;
    let response: Response;
    try {
      deps = createDeps();
      response = await handler(request, deps);
    } catch (error) {
      console.error("[instagram]", error instanceof Error ? error.message : "unknown");
      const missing = error instanceof Error && error.message.startsWith("Missing secret");
      response = Response.json(
        {
          ok: false,
          error: missing
            ? "The Edge Function secrets aren't all set. Check the function logs."
            : "Something went wrong. Check the function logs.",
        },
        { status: 500 },
      );
    }
    // After the answer, and never a reason to fail.
    deps?.background(
      deps.store
        .recordCall(
          name,
          request.headers.has("x-cron-secret") ? "cron" : "request",
          response.status >= 500,
        )
        .catch(() => console.error("[instagram] the call couldn't be counted")),
    );
    return response;
  });
}
