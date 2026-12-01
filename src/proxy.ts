import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { BARE_HEADER, BARE_PAGES } from "@/lib/bare-pages";
import {
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
} from "@/lib/session-config";
import { logSession, requestInfo } from "@/lib/session-log";

export function proxy(request: NextRequest) {
  const session = request.cookies.get(SESSION_COOKIE_NAME);
  const hasSession = session !== undefined;
  const isLogin = request.nextUrl.pathname === "/login";

  if (!hasSession && !isLogin) {
    // Diagnostics (see lib/session-log.ts): a browser that WAS logged in and
    // now arrives without the cookie is what "thrown out" looks like.
    const info = requestInfo(
      request.headers,
      request.cookies.getAll().map((c) => c.name)
    );
    logSession(
      "no-session-redirect",
      { path: request.nextUrl.pathname, ...info },
      `${info.host}|${request.nextUrl.pathname}`
    );
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }

  if (hasSession && isLogin) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    url.search = "";
    return NextResponse.redirect(url);
  }

  // A bare page (no header/sidebar/dock) — tell the root layout.
  let res = NextResponse.next();
  if (BARE_PAGES.includes(request.nextUrl.pathname)) {
    const headers = new Headers(request.headers);
    headers.set(BARE_HEADER, "1");
    res = NextResponse.next({ request: { headers } });
  }
  // Sliding refresh: re-stamp the session cookie's lifetime on authed page
  // loads so an already-open session also becomes persistent and survives
  // browser/Windows restarts (otherwise a stale tab's red door/gate buttons
  // return "לא מחובר" until a full reload). See session-config.ts.
  //
  // NOT on server actions or RSC fetches: a cookie set during a server action
  // makes Next mark it as "revalidated", so every background poll (~40/min)
  // forced a full refetch + re-render of the whole page, on client and server.
  const isBackground =
    request.headers.has("next-action") || request.headers.has("rsc");
  if (hasSession && !isBackground) {
    res.cookies.set(SESSION_COOKIE_NAME, session.value, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_MAX_AGE_SECONDS,
    });
  }
  return res;
}

export const config = {
  matcher: [
    // Run on every route except API routes, _next internals, and common static assets.
    "/((?!api|_next/static|_next/image|favicon.ico|logo.png|.*\\.png$|.*\\.svg$|.*\\.jpg$).*)",
  ],
};
