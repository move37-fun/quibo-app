/**
 * Which routes the consent layer applies to.
 *
 * Kept separate from lib/consent/context.tsx so the rule is pure and testable
 * without React or a DOM, matching lib/admin/phone.ts and lib/admin/status.ts.
 */

import { CONSENT } from "@/config/consent";

/**
 * Whether `pathname` is an internal staff route, where the consent layer does
 * not apply.
 *
 * Segment-aware rather than a bare `startsWith`: a prefix matches only when the
 * path equals it or continues with `/`. Naive prefix matching would also swallow
 * a future public page such as `/admin-guide` and suppress its banner — a PECR
 * problem, not a cosmetic one.
 *
 * Case-sensitive, mirroring Next's routing, where `/ADMIN` resolves to no route.
 * A falsy pathname returns false (treated as public) for the same asymmetry:
 * wrongly showing the banner on an internal page is the cosmetic bug this fixes,
 * whereas wrongly hiding it on a public page breaks consent collection.
 *
 * Accepts `null`/`undefined` (not just `""`) so the fail-open contract this
 * file already tests is expressible in the signature — `usePathname()` itself
 * returns `string`, but a future caller with a nullable pathname shouldn't
 * need a cast to satisfy this function.
 */
export function isInternalRoute(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return matchesPrefix(pathname, CONSENT.INTERNAL_ROUTE_PREFIXES);
}

/**
 * Segment-aware prefix match, shared by both predicates so they cannot drift in
 * MATCHING behaviour while differing — correctly — in what they suppress.
 */
function matchesPrefix(pathname: string, prefixes: readonly string[]): boolean {
  return prefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

/**
 * Whether `pathname` is a route whose URL carries a credential, so the Meta
 * Pixel must not run there — its PageView payload includes the full document
 * URL, and on these routes that URL IS the secret (finding 15).
 *
 * ⚠️ ANALYTICS ONLY, AND THAT ASYMMETRY IS THE WHOLE POINT. Unlike
 * `isInternalRoute`, this must NOT suppress the consent banner: the visitor here
 * is a subbie looking at their own documents — the data subject — and hiding
 * their choice would trade a privacy bug for a PECR one. The split is enforced
 * in lib/consent/context.tsx, which keeps `bannerOpen` on `isInternalRoute`
 * alone.
 *
 * Same fail-open contract as its sibling for a falsy pathname: analytics stays
 * on rather than being silently suppressed by an unreadable path.
 */
export function isCredentialBearingRoute(
  pathname: string | null | undefined,
): boolean {
  if (!pathname) return false;
  if (matchesPrefix(pathname, CONSENT.CREDENTIAL_ROUTE_PREFIXES)) return true;
  // The second segment is a bearer payment token. Public offer and checkout
  // routes are kept measurable; tokenised campaign routes never load the Pixel.
  return (
    /^\/cis-refund-(upfront|guided)\/[^/]+(?:\/|$)/.test(pathname) &&
    !/^\/cis-refund-(upfront|guided)\/checkout(?:\/|$)/.test(pathname) &&
    !/^\/cis-refund-guided\/thank-you(?:\/|$)/.test(pathname)
  );
}
