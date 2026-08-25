/**
 * Browser session ids — TWO of them, deliberately, because they answer to
 * different law and so must have different lifetimes.
 *
 * ## `qb_sid` — the functional id (strictly necessary)
 *
 * Binds a captured lead to the browser that captured it, so the in-calculator
 * bank-statement upload can prove ownership (door 1 in lib/bank-statements/store.ts
 * compares it against `leads.session_id`). It is minted at CAPTURE — the moment
 * the subbie asks for the service it exists to deliver — and never before, which
 * is what makes the PECR reg 6(4)(b) "strictly necessary for a service the user
 * requested" exemption apply to it. Minting it on page load, as this module used
 * to, could not be defended that way: on a cold landing page there is no service
 * requested and no state to carry.
 *
 * ## `qb_asid` — the analytics id (consented)
 *
 * Stitches a visitor's events together so a funnel can be read. That is
 * measurement, not necessity, so the ICO treats it as requiring consent — it
 * exists only while `analytics_ads` is granted, and is never minted otherwise.
 *
 * ## Why they must never be the same value
 *
 * A single id doing both jobs is a non-essential analytics identifier wearing a
 * necessity argument. `resolveEventSessionId` therefore MUST NOT read or mint
 * `qb_sid`: a subbie who captured a lead but declined analytics holds that
 * cookie, and stitching their events by it would be tracking them without
 * consent while looking, in the database, exactly like consented traffic.
 *
 * Both are **session cookies** (no Max-Age/Expires → dropped when the browser
 * session ends) rather than localStorage: each must survive reloads within a
 * visit, neither should persist indefinitely.
 */

import { readConsent } from "@/lib/consent/cookie";
import { isInternalRoute } from "@/lib/consent/routes";

/** Functional: lead ↔ browser binding for the statement upload. */
const FUNCTIONAL_COOKIE = "qb_sid";
/** Analytics: event stitching. Only ever written while consent is granted. */
const ANALYTICS_COOKIE = "qb_asid";

function readCookie(name: string): string | undefined {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : undefined;
}

function writeSessionCookie(name: string, value: string): void {
  // path=/ so it's seen everywhere; SameSite=Lax is enough (same-site POSTs).
  // biome-ignore lint/suspicious/noDocumentCookie: intentional first-party cookie write; document.cookie is the correct client-side API here (no async CookieStore requirement)
  document.cookie = `${name}=${value}; path=/; SameSite=Lax`;
}

/**
 * Return the functional session id, minting one if absent.
 *
 * Call this ONLY where the subbie has actually requested the service it
 * supports — at lead capture, and when binding a statement upload to the lead
 * it belongs to. It is deliberately idempotent and cookie-backed rather than
 * threaded through props: the calculator's resume path restores `leadId` from
 * sessionStorage but not the session id, so after a reload the upload step has
 * nowhere else to recover the binding from.
 *
 * Browser-only — returns "" on the server (no document/crypto), where it isn't used.
 */
export function getOrCreateFunctionalSessionId(): string {
  if (typeof document === "undefined") return "";

  const existing = readCookie(FUNCTIONAL_COOKIE);
  if (existing) return existing;

  const id = crypto.randomUUID();
  writeSessionCookie(FUNCTIONAL_COOKIE, id);
  return id;
}

/**
 * The session id for an analytics event — the ONE door every `track()` call
 * site goes through.
 *
 * With analytics consent granted, this is the real `qb_asid` and events join up
 * into a session. Without it, the id is generated per event and **never written
 * to the device**, so the event is still recorded but is unlinkable to any
 * other. That keeps the rejected half of the funnel countable — a
 * consent-gated tracker can never see its own rejections — without storing an
 * identifier we have no consent for.
 *
 * `known` travels back with the id rather than being re-derived by the caller,
 * so the two can never disagree: a row whose event payload says the session was
 * not known names an id that exists on that row alone. It MUST NOT be joined to
 * anything, or counted as a distinct visitor.
 */
export interface EventSessionId {
  /** The value to send as `sessionId`. */
  id: string;
  /** True when `id` is the real `qb_asid` and joins to the rest of the session. */
  known: boolean;
}

export function resolveEventSessionId(): EventSessionId {
  // SSR/tests: no cookie jar, and track() is browser-only anyway.
  if (typeof document === "undefined") return { id: "", known: false };

  // Read the stored choice directly rather than taking consent as an argument:
  // this is called from effects and callbacks that are not all inside the
  // provider, and a call site that forgot to pass it would silently mint.
  //
  // The route check mirrors what the provider does with `analyticsGranted`, and
  // is needed for the same reason it is: `quibo_consent` is written Path=/, so a
  // staff member who accepted analytics on the marketing site carries that grant
  // onto /admin. `track()` does NOT go through the provider, so without this the
  // two would disagree and an internal page would mint an analytics cookie the
  // consent layer considers ungranted there. Read from `location` because that
  // is what a non-React caller has; the App Router keeps it current across soft
  // navigations.
  if (isInternalRoute(window.location.pathname)) {
    return { id: crypto.randomUUID(), known: false };
  }

  if (readConsent()?.analytics_ads !== true) {
    // Ephemeral: generated per event, never written to a cookie or to storage.
    return { id: crypto.randomUUID(), known: false };
  }

  const existing = readCookie(ANALYTICS_COOKIE);
  if (existing) return { id: existing, known: true };

  const id = crypto.randomUUID();
  writeSessionCookie(ANALYTICS_COOKIE, id);
  return { id, known: true };
}
