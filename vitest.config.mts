import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // `server-only` throws outside the React Server environment; stub it in tests.
      // The Edge Functions' database client, replaced by one for the test database.
      "npm:@supabase/supabase-js@2": fileURLToPath(
        new URL("./tests/support/edge-supabase.ts", import.meta.url),
      ),
      "server-only": fileURLToPath(new URL("./tests/support/empty.ts", import.meta.url)),
    },
  },
  test: {
    // Each database suite starts Postgres and applies every migration first.
    hookTimeout: 60_000,
    environment: "node",
    include: ["tests/**/*.test.{ts,tsx}"],
    setupFiles: ["./tests/support/setup.ts"],
    testTimeout: 30_000,
    restoreMocks: true,
  },
});
