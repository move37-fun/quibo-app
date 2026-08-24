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

/**
 * Session id for an event fired OUTSIDE the calculator, where minting `qb_sid`
 * would itself be a consent problem.
 *
 * `events.session_id` is `not null` and /api/events rejects a POST without one,
 * but `qb_sid` is minted only when the calculator mounts — so an event fired on
 * a landing page (the cookie banner being answered) has no session to name. The
 * tempting fix, calling `getOrCreateSessionId()` there, writes a non-essential
 * analytics cookie at the exact moment someone may be REJECTING analytics: the
 * "strictly necessary" argument that covers `qb_sid` inside the calculator (it
 * carries state across the calc → capture round-trip) does not extend to a page
 * where there is no flow to carry.
 *
 * So: reuse the real session when one already exists, otherwise return a
 * one-shot id that is **never persisted anywhere on the device**. Nothing is
 * stored, and the rejection still gets recorded — which is the half a
 * consent-gated tracker can never see.
 *
 * `known` travels back with the id rather than being re-derived by the caller,
 * so the two can never disagree: a row whose event payload says the session was
 * not known names an id that exists on that row alone. It MUST NOT be joined to
 * anything, or counted as a distinct visitor.
 */
export interface EventSessionId {
  /** The value to send as `sessionId`. */
  id: string;
  /** True when `id` is the real `qb_sid` and joins to the rest of the session. */
  known: boolean;
}

export function resolveEventSessionId(): EventSessionId {
  // SSR/tests: no cookie jar, and track() is browser-only anyway.
  if (typeof document === "undefined") return { id: "", known: false };

  const existing = readCookie(COOKIE);
  if (existing) return { id: existing, known: true };

  // Ephemeral: generated per event, never written to a cookie or to storage.
  return { id: crypto.randomUUID(), known: false };
}
