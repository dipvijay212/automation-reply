import "server-only";

import { cookies } from "next/headers";

import { getServerEnv } from "@/lib/env/server";

import {
  createRecoveryToken,
  RECOVERY_COOKIE,
  RECOVERY_TTL_MS,
  verifyRecoveryToken,
} from "./recovery-token";

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
};

function secret() {
  // Server-only secret; never sent to the browser. Rotating it invalidates
  // outstanding recovery links' cookies, which is harmless.
  return getServerEnv().SUPABASE_SECRET_KEY;
}

export async function issueRecoveryCookie(userId: string) {
  const { value } = createRecoveryToken(userId, secret());
  (await cookies()).set(RECOVERY_COOKIE, value, {
    ...cookieOptions,
    maxAge: Math.floor(RECOVERY_TTL_MS / 1000),
  });
}

export async function hasValidRecoveryCookie(userId: string): Promise<boolean> {
  const token = (await cookies()).get(RECOVERY_COOKIE)?.value;
  return verifyRecoveryToken(token, userId, secret());
}

export async function clearRecoveryCookie() {
  (await cookies()).set(RECOVERY_COOKIE, "", { ...cookieOptions, maxAge: 0 });
}
