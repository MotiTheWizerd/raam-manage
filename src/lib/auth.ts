import "server-only";

import { cookies, headers } from "next/headers";
import { cache } from "react";
import { db } from "./db";
import { logSession, requestInfo } from "./session-log";
import {
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  SESSION_SINCE_COOKIE_NAME,
} from "./session-config";

const COOKIE_NAME = SESSION_COOKIE_NAME;

export type UserRole = "lobbyist" | "manager";

export type CurrentUser = {
  id: number;
  lobbyist_name: string;
  user_role: UserRole;
};

export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const cookieStore = await cookies();
  const raw = cookieStore.get(COOKIE_NAME)?.value;
  if (!raw) {
    // An API call/poll (fetch, not a page load) with no session cookie: a tab
    // that was logged in and lost it. API routes skip the proxy, so log here.
    // (Page loads without a cookie are logged by the proxy.)
    const h = await headers();
    if (h.get("sec-fetch-dest") === "empty") {
      const info = requestInfo(h, cookieStore.getAll().map((c) => c.name));
      logSession(
        "api-no-session",
        { referer: h.get("referer") ?? undefined, ...info },
        info.host
      );
    }
    return null;
  }

  const id = parseInt(raw, 10);
  const row = Number.isNaN(id)
    ? undefined
    : (db
        .prepare(
          `SELECT id, lobbyist_name, user_role
           FROM users
           WHERE id = ? AND is_active = 1`
        )
        .get(id) as CurrentUser | undefined);

  if (!row) {
    // A cookie IS there but doesn't name an active user — the server treats
    // the request as logged out. Diagnostics, see lib/session-log.ts.
    const h = await headers();
    const info = requestInfo(h, cookieStore.getAll().map((c) => c.name));
    logSession("invalid-session", { cookie: raw, ...info }, `${info.host}|${raw}`);
  }
  return row ?? null;
});

/** Log a login / logout with who and from where (see lib/session-log.ts). */
export async function logAuthEvent(
  event: string,
  details: Record<string, unknown>
): Promise<void> {
  const [h, cookieStore] = await Promise.all([headers(), cookies()]);
  logSession(event, {
    ...details,
    ...requestInfo(h, cookieStore.getAll().map((c) => c.name)),
  });
}

export async function setSessionCookie(userId: number): Promise<void> {
  const cookieStore = await cookies();
  // Persistent cookie (not session-only) so the trusted lobby PC stays logged
  // in across browser/Windows restarts. The proxy re-stamps this lifetime on
  // every authed request (sliding refresh), so existing sessions become
  // persistent too. See session-config.ts for the why.
  cookieStore.set(COOKIE_NAME, String(userId), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
  // Stamp when this session began so the shift-boundary auto-logout (ShiftGuard)
  // can tell an incoming lobbyist (just logged in) from the outgoing one.
  cookieStore.set(SESSION_SINCE_COOKIE_NAME, String(Date.now()), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(COOKIE_NAME);
  cookieStore.delete(SESSION_SINCE_COOKIE_NAME);
}

export async function isManager(): Promise<boolean> {
  const user = await getCurrentUser();
  return user?.user_role === "manager";
}
