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
  return CONSENT.INTERNAL_ROUTE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}
