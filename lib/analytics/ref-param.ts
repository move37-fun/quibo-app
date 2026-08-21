/**
 * Carry the `?ref=` attribution token across an internal link.
 *
 * `?ref=` is how a paid click becomes attributable in OUR database: the
 * Calculator reads it from `window.location.search` on the page it is mounted on
 * (components/Calculator.tsx) and threads it into both the `lead_captured` event
 * and the `leads.ref` column. That matters more than it looks, because the Meta
 * Pixel is gated on opt-in consent that defaults to off — so in-platform
 * reporting sees only a fraction of real signups, and `leads.ref` is the only
 * complete record of which ad a customer came from.
 *
 * The gap this closes: the Calculator lives on the trade pages, not the homepage.
 * A visitor landing on `/?ref=fb-ad1` and clicking through the homepage trade
 * picker arrived at `/plumber-tax-calculator` with no `ref` at all, so the click
 * was silently unattributable. Nothing errored; the lead simply looked organic.
 */

/** Longest `ref` we will reflect into a link. */
const MAX_REF_LENGTH = 64;

/**
 * Build the query string that forwards a `ref` onto an internal href.
 *
 * @param raw the `ref` search param as Next hands it over — a string, an array
 *   (when the URL repeats the key, e.g. `?ref=a&ref=b`), or undefined.
 * @returns `"?ref=<encoded>"`, or `""` when there is nothing worth forwarding.
 *
 * Truncates rather than rejecting an over-long value: a `ref` is a marketing
 * label we choose, so anything long is either a mistake or someone reflecting
 * junk through our own links, and neither deserves a full-length href. The value
 * is URL-encoded because it reaches an `href` attribute directly.
 */
export function refQuery(raw: string | string[] | undefined): string {
  const first = Array.isArray(raw) ? raw[0] : raw;
  const value = first?.trim().slice(0, MAX_REF_LENGTH);
  if (!value) return "";
  return `?ref=${encodeURIComponent(value)}`;
}
