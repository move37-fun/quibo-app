/**
 * Interpolate the `{town}` token in hero copy.
 *
 * Trade headlines are authored with an optional `{town}` token, e.g.
 *   "Electricians in {town} — claim back the CIS tax you overpaid"
 *
 * On a town page we substitute the town name. On the canonical (no-town) page we
 * drop the whole " in {town}" clause so the copy reads naturally, and clear any
 * stray token as a safety net.
 */
export function interpolateTown(template: string, town?: string): string {
  if (town) return template.replaceAll("{town}", town);
  return template
    .replace(/\s+in\s+\{town\}/gi, "") // "Electricians in {town} —" → "Electricians —"
    .replaceAll("{town}", "")
    .replace(/\s{2,}/g, " ")
    .trim();
}
