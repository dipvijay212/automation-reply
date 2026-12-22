import "server-only";

import { z } from "zod";

const optionalString = z
  .string()
  .optional()
  .transform((value) => (value && value.trim().length > 0 ? value.trim() : undefined));

const serverEnvSchema = z.object({
  SUPABASE_SECRET_KEY: z.string().min(1),
  ADMIN_EMAIL: z.email().transform((value) => value.toLowerCase()),

  // Only for /api/webhooks/instagram. The Instagram Edge Functions have their
  // own secrets (supabase/functions/.env.example).
  META_APP_SECRET: optionalString,
  META_WEBHOOK_VERIFY_TOKEN: optionalString,

  CRON_SECRET: optionalString,

  // Cloudinary storage for product images (server-only).
  CLOUDINARY_CLOUD_NAME: optionalString,
  CLOUDINARY_API_KEY: optionalString,
  CLOUDINARY_API_SECRET: optionalString,
  CLOUDINARY_FOLDER: optionalString,
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cached: ServerEnv | undefined;

/**
 * Validated server-only environment. Importing this module from a Client
 * Component fails the build (via `server-only`), so secrets never ship to the
 * browser. Parsed lazily so `next build` works before secrets are configured.
 */
export function getServerEnv(): ServerEnv {
  if (cached) return cached;

  const parsed = serverEnvSchema.safeParse({
    SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY,
    ADMIN_EMAIL: process.env.ADMIN_EMAIL,
    META_APP_SECRET: process.env.META_APP_SECRET,
    META_WEBHOOK_VERIFY_TOKEN: process.env.META_WEBHOOK_VERIFY_TOKEN,
    CRON_SECRET: process.env.CRON_SECRET,
    CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME,
    CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY,
    CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET,
    CLOUDINARY_FOLDER: process.env.CLOUDINARY_FOLDER,
  });

  if (!parsed.success) {
    throw new Error(
      `Invalid server environment variables:\n${z.prettifyError(parsed.error)}\nSee .env.example.`,
    );
  }

  cached = parsed.data;
  return cached;
}
