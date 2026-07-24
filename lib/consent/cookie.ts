/**
 * First-party consent cookie read/write. We use a real cookie (not
 * localStorage) because the cookie is the defensible PECR record of consent.
 *
 * Browser-only: every function no-ops / returns null when `document` is absent
 * (SSR, tests). The cookie is intentionally NOT HttpOnly — the client must read
 * it to gate the pixel — but it is SameSite=Lax and Secure on https.
 */

import { CONSENT, type ConsentValue } from "@/config/consent";

/** Parse the stored cookie, or `null` when no valid choice has been made yet. */
export function readConsent(): ConsentValue | null {
  if (typeof document === "undefined") return null;
  const prefix = `${CONSENT.COOKIE_NAME}=`;
  const raw = document.cookie
    .split("; ")
    .find((c) => c.startsWith(prefix))
    ?.slice(prefix.length);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(decodeURIComponent(raw)) as Partial<ConsentValue>;
    if (typeof parsed.analytics_ads !== "boolean") return null;
    // A stored choice from an older schema version is treated as "no choice"
    // so the banner re-prompts against the current categories.
    if (parsed.v !== CONSENT.VERSION) return null;
    return {
      v: CONSENT.VERSION,
      analytics_ads: parsed.analytics_ads,
      ts: typeof parsed.ts === "number" ? parsed.ts : 0,
    };
  } catch {
    return null;
  }
}

/** Persist the choice for `analytics_ads` (necessary is always implied true). */
export function writeConsent(analyticsAds: boolean): ConsentValue {
  const value: ConsentValue = {
    v: CONSENT.VERSION,
    analytics_ads: analyticsAds,
    ts: Date.now(),
  };
  if (typeof document === "undefined") return value;
  const maxAge = CONSENT.COOKIE_MAX_AGE_DAYS * 24 * 60 * 60;
  const secure = location.protocol === "https:" ? "; Secure" : "";
  // biome-ignore lint/suspicious/noDocumentCookie: intentional first-party consent cookie write; document.cookie is the correct client-side API here
  document.cookie =
    `${CONSENT.COOKIE_NAME}=${encodeURIComponent(JSON.stringify(value))}` +
    `; Path=/; Max-Age=${maxAge}; SameSite=Lax${secure}`;
  return value;
}

/** Delete the cookie (used when clearing a prior choice). */
export function clearConsent(): void {
  if (typeof document === "undefined") return;
  // biome-ignore lint/suspicious/noDocumentCookie: intentional first-party consent cookie deletion; document.cookie is the correct client-side API here
  document.cookie = `${CONSENT.COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax`;
}
