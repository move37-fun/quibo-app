/**
 * Anonymous browser session id.
 *
 * `calc_done` fires before the user gives any details, so there's no lead to attach.
 * We mint a stable per-session id the moment the calculator loads and reuse it for
 * every event in the flow (and stamp it onto the lead at capture) so anonymous events
 * can later be joined back to the lead they became.
 *
 * Stored in a **session cookie** (no Max-Age/Expires → dropped when the browser session
 * ends), not localStorage: it must survive the calc → capture round-trip and reloads
 * within the session, but shouldn't persist indefinitely.
 */

const COOKIE = "qb_sid";

function readCookie(name: string): string | undefined {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : undefined;
}

/**
 * Return the current session id, minting and persisting one if absent.
 * Browser-only — returns "" on the server (no document/crypto), where it isn't used.
 */
export function getOrCreateSessionId(): string {
  if (typeof document === "undefined") return "";

  const existing = readCookie(COOKIE);
  if (existing) return existing;

  const id = crypto.randomUUID();
  // Session cookie: path=/ so it's seen everywhere; SameSite=Lax is enough (same-site POSTs).
  // biome-ignore lint/suspicious/noDocumentCookie: intentional first-party cookie write; document.cookie is the correct client-side API here (no async CookieStore requirement)
  document.cookie = `${COOKIE}=${id}; path=/; SameSite=Lax`;
  return id;
}
