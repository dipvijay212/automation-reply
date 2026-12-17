import type { createTestDatabase } from "./pglite-supabase";

/**
 * Stands in for npm:@supabase/supabase-js in the Edge Functions' store.ts, so
 * the real store runs against the real migrations. Only rpc() is supported.
 */
let current: Awaited<ReturnType<typeof createTestDatabase>> | null = null;
export const useDatabase = (t: typeof current) => void (current = t);

async function rpc(name: string, args: Record<string, unknown> = {}) {
  const t = current!;
  const keys = Object.keys(args);
  const call = `public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(", ")})`;
  try {
    const [fn] = await t.rows<{ many: boolean; kind: string }>(
      `select proretset as many, prorettype::regtype::text as kind from pg_proc
       where proname = '${name}' and pronamespace = 'public'::regnamespace`,
    );
    const sql =
      fn!.kind === "void" ? `select ${call}` : `select to_jsonb(r) as value from ${call} r`;
    const { rows } = await t.as("service_role", null, () =>
      t.db.query<{ value?: unknown }>(
        sql,
        keys.map((key) => args[key]),
      ),
    );
    if (fn!.kind === "void") return { data: null, error: null };
    return { data: fn!.many ? rows.map((r) => r.value) : (rows[0]?.value ?? null), error: null };
  } catch (error) {
    return { data: null, error: { message: (error as Error).message } };
  }
}
export const createClient = () => ({ rpc });
