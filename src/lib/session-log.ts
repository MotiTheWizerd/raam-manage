// Session diagnostics — one "[session] …" line per login, logout and missing/
// invalid session, written to stdout (pm2 → logs/pm2-out.log, timestamped).
// Added 2026-12-01 to find why the morning lobbyist is sent back to the login
// screen several times a day with nobody pressing "יציאה".
//
// Plain module (no "server-only") so the proxy can import it too. A request
// without a session repeats every few seconds from a tab's pollers, so the
// same event+host+path is logged at most once a minute.

type Headerish = { get(name: string): string | null };

const RATE_MS = 60_000;
const g = globalThis as unknown as { __sessionLogSeen?: Map<string, number> };
const seen = (g.__sessionLogSeen ??= new Map());

/** Who is asking: host they typed, client IP (if any proxy set it), browser. */
export function requestInfo(h: Headerish, cookieNames?: string[]) {
  const ua = h.get("user-agent") ?? "";
  const browser =
    ua.match(/(Edg|OPR|Chrome|Firefox|Safari)\/[\d.]+/)?.[0] ?? ua.slice(0, 40);
  return {
    host: h.get("host") ?? "?",
    ip: h.get("x-forwarded-for") ?? h.get("x-real-ip") ?? undefined,
    browser,
    kind: h.get("next-action")
      ? "action"
      : h.get("rsc")
        ? "rsc"
        : (h.get("sec-fetch-dest") ?? undefined),
    // Which cookies the browser still sent: tells "browser wiped everything"
    // apart from "only our session cookies are gone".
    cookies: cookieNames?.join(",") || "none",
  };
}

export function logSession(
  event: string,
  details: Record<string, unknown>,
  rateKey?: string
): void {
  if (rateKey !== undefined) {
    const key = `${event}|${rateKey}`;
    const now = Date.now();
    const last = seen.get(key);
    if (last !== undefined && now - last < RATE_MS) return;
    seen.set(key, now);
    if (seen.size > 500) {
      for (const [k, t] of seen) if (now - t >= RATE_MS) seen.delete(k);
    }
  }
  const parts = Object.entries(details)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${k}=${typeof v === "string" ? JSON.stringify(v) : v}`);
  console.log(`[session] ${event} ${parts.join(" ")}`);
}
