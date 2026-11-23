// Access control for the local dashboard.
//
// The dashboard only listens on 127.0.0.1, but that alone does not keep other
// websites out: a page open in the user's browser can still reach it.
//   - WebSocket handshakes are not covered by the same-origin policy, so any
//     site could open ws://127.0.0.1:<port>/ws and receive live screenshots,
//     tool inputs (including values typed into password fields), console logs
//     and URLs. Fixed by checking the Origin header on upgrade.
//   - DNS rebinding lets an attacker's hostname resolve to 127.0.0.1 and read
//     the HTTP API as "same origin". Fixed by checking the Host header.
//   - Cross-site <img>/<link> requests to /api/* are refused via
//     Sec-Fetch-Site, so other sites cannot even embed session screenshots.

const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** True when the Host header names a loopback host (any port, or no port). */
export function isAllowedHost(host: string | undefined | null): boolean {
  if (!host) return false;
  const lower = host.trim().toLowerCase();
  // "[::1]:7823" keeps its brackets; "localhost:7823" and "127.0.0.1:7823" split on the last ':'.
  const hostname = lower.startsWith('[')
    ? lower.slice(0, lower.indexOf(']') + 1)
    : lower.replace(/:\d+$/, '');
  return LOOPBACK_HOSTNAMES.has(hostname);
}

/** Origins the dashboard's own page can have. */
export function dashboardOrigins(port: number): string[] {
  return [...LOOPBACK_HOSTNAMES].map((h) => `http://${h}:${port}`);
}

/**
 * True when the Origin header belongs to the dashboard itself. A missing
 * Origin is allowed: browsers always send one on WebSocket handshakes, so a
 * request without it comes from a local non-browser client (tests, scripts),
 * which could reach the port anyway.
 */
export function isAllowedOrigin(origin: string | undefined | null, port: number): boolean {
  if (origin === undefined || origin === null || origin === '') return true;
  return dashboardOrigins(port).includes(origin.trim().toLowerCase());
}

/** Sec-Fetch-Site values that may read the API: our own page, or the user typing the URL. */
export function isAllowedFetchSite(site: string | undefined | null): boolean {
  if (!site) return true; // old browsers and non-browser clients don't send it
  return site === 'same-origin' || site === 'none';
}

export const SESSION_ID_RE = /^qa_[0-9a-f]{8}$/;
export const SCREENSHOT_FILE_RE = /^\d{10,16}(?:-[0-9a-f]{1,16})?\.(?:png|jpe?g)$/;

export function isValidSessionId(id: string): boolean {
  return SESSION_ID_RE.test(id);
}

export function isValidScreenshotFile(name: string): boolean {
  return SCREENSHOT_FILE_RE.test(name);
}
