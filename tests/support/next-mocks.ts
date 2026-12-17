import { vi } from "vitest";

/** Mirrors Next.js: redirect() throws a control-flow error with a digest. */
export class RedirectError extends Error {
  digest: string;
  constructor(public url: string) {
    super(`NEXT_REDIRECT:${url}`);
    this.digest = `NEXT_REDIRECT;replace;${url};307;`;
  }
}

export const redirectMock = vi.fn((url: string): never => {
  throw new RedirectError(url);
});

/** Runs fn and returns the URL it redirected to (or throws if it didn't). */
export async function captureRedirect(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
  } catch (error) {
    if (error instanceof RedirectError) return error.url;
    throw error;
  }
  throw new Error("Expected a redirect");
}

/** In-memory cookie jar standing in for next/headers cookies(). */
export function createCookieJar() {
  const store = new Map<string, string>();
  return {
    store,
    api: {
      get: (name: string) => (store.has(name) ? { name, value: store.get(name)! } : undefined),
      getAll: () => [...store].map(([name, value]) => ({ name, value })),
      set: (name: string, value: string, options?: { maxAge?: number }) => {
        if (options?.maxAge === 0) store.delete(name);
        else store.set(name, value);
      },
    },
  };
}
