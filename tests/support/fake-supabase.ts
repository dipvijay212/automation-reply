import { vi } from "vitest";

export type FakeSupabaseOptions = {
  /** JWT subject + email returned by getClaims; null = no session. */
  user?: { id: string; email: string } | null;
  claimsError?: unknown;
  /** profiles.role for the user; null = no profile row. */
  role?: string | null;
  profileError?: { message: string } | null;
};

/** Minimal stand-in for the Supabase server client used by the auth code. */
export function createFakeSupabase(options: FakeSupabaseOptions = {}) {
  const state = { user: options.user ?? null };

  const auth = {
    getClaims: vi.fn(async () =>
      options.claimsError
        ? { data: null, error: options.claimsError }
        : {
            data: state.user ? { claims: { sub: state.user.id, email: state.user.email } } : null,
            error: null,
          },
    ),
    signInWithPassword: vi.fn(async (_credentials: { email: string; password: string }) => ({
      data: { user: state.user },
      error: null as unknown,
    })),
    signOut: vi.fn(async (_options?: { scope?: string }) => ({ error: null })),
    updateUser: vi.fn(async (_attributes: { password?: string }) => ({
      data: {},
      error: null as unknown,
    })),
    resetPasswordForEmail: vi.fn(async (_email: string, _options?: { redirectTo?: string }) => ({
      data: {},
      error: null as unknown,
    })),
    verifyOtp: vi.fn(async (_params: unknown) => ({
      data: { user: state.user },
      error: null as unknown,
    })),
    exchangeCodeForSession: vi.fn(async (_code: string) => ({
      data: { user: state.user },
      error: null as unknown,
    })),
  };

  const maybeSingle = vi.fn(async () => ({
    data: options.role === undefined || options.role === null ? null : { role: options.role },
    error: options.profileError ?? null,
  }));
  const from = vi.fn((_table: string) => ({
    select: () => ({ eq: () => ({ maybeSingle }) }),
  }));

  return { auth, from, state };
}

export type FakeSupabase = ReturnType<typeof createFakeSupabase>;
