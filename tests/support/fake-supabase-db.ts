import { vi } from "vitest";

/**
 * Chainable stand-in for a Supabase client (query builder, rpc, storage).
 * Every query is recorded; `resolve` decides what each one returns.
 */
export type Result = { data?: unknown; error?: unknown; count?: number };
export type Query = {
  table: string;
  op: "select" | "insert" | "update" | "upsert" | "delete";
  payload?: unknown;
  filters: Record<string, unknown>;
};

export function createFakeClient(resolve: (q: Query) => Result) {
  const queries: Query[] = [];
  const run = (q: Query) => {
    queries.push(q);
    const r = resolve(q);
    return { data: r.data ?? null, error: r.error ?? null, count: r.count ?? null };
  };
  const from = (table: string) => {
    const q: Query = { table, op: "select", filters: {} };
    const builder: Record<string, unknown> = {};
    const chain = () => builder;
    Object.assign(builder, {
      select: chain,
      order: chain,
      in: chain,
      is: chain,
      limit: chain,
      gte: chain,
      insert: (payload: unknown) => ((q.op = "insert"), (q.payload = payload), builder),
      update: (payload: unknown) => ((q.op = "update"), (q.payload = payload), builder),
      upsert: (payload: unknown) => ((q.op = "upsert"), (q.payload = payload), builder),
      delete: () => ((q.op = "delete"), builder),
      eq: (column: string, value: unknown) => ((q.filters[column] = value), builder),
      single: async () => run(q),
      maybeSingle: async () => run(q),
      then: (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) =>
        Promise.resolve(run(q)).then(ok, fail),
    });
    return builder;
  };
  const bucket = {
    createSignedUrls: vi.fn(async (paths: string[]) => ({
      data: paths.map((path) => ({ path, signedUrl: `https://signed.test/${path}`, error: null })),
      error: null,
    })),
    download: vi.fn(async (_path: string): Promise<{ data: Blob | null; error: unknown }> => ({
      data: null,
      error: { status: 400 },
    })),
    remove: vi.fn(async (paths: string[]) => ({
      data: paths.map((name) => ({ name })),
      error: null,
    })),
    createSignedUrl: vi.fn(async (path: string) => ({
      data: { signedUrl: `https://signed.test/${path}` },
      error: null,
    })),
    createSignedUploadUrl: vi.fn(async (path: string) => ({
      data: { signedUrl: `https://upload.test/${path}?token=t`, token: "t", path },
      error: null,
    })),
  };
  const rpc = vi.fn(async (_fn: string, _args: unknown) => ({
    data: [] as unknown[],
    error: null,
  }));
  return { from, rpc, storage: { from: () => bucket }, bucket, queries };
}
