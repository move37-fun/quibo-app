/**
 * Trades config — the single list that drives:
 *   - the static routes (`/[slug]`, one page per trade)
 *   - each trade's "skin" (headline, copy)
 *   - the per-trade expense lookup key into `tax-rates.ts`
 *
 * Add a trade here and a new statically-generated calculator page appears.
 */

export interface Trade {
  /** Stable key — also the lookup key in TRADE_EXPENSE_RATES. */
  id: string;
  /** Full URL slug, e.g. "plumber-tax-calculator" => /plumber-tax-calculator */
  slug: string;
  /** Human label, lower-case noun ("plumber"). */
  name: string;
  /** Plural label for headlines ("plumbers"). */
  plural: string;
  /** Hero headline. */
  headline: string;
  /** One-line subhead under the headline. */
  subhead: string;
}

/**
 * A trade name with its indefinite article ("a plumber", "an electrician").
 *
 * Copy interpolates trade names after an article in three places, and a hard-coded
 * "a" produced "a electrician average" on every electrician page. One helper rather
 * than three fixes, so adding a vowel-initial trade cannot reintroduce it.
 *
 * Deliberately a plain vowel test, not a pronunciation one: it is correct for every
 * name in TRADES and for the CATCH_ALL_TRADE. English disagrees with the letter test
 * when a word STARTS with a consonant sound behind a vowel ("a useful…") or a vowel
 * sound behind a consonant ("an hour"), so a trade like "upholsterer" would need a
 * real exception list here — add one at that point rather than trusting this.
 */
export function withArticle(name: string): string {
  return `${/^[aeiou]/i.test(name) ? "an" : "a"} ${name}`;
}

/**
 * Catch-all for any CIS subcontractor whose trade isn't named below (window
 * fitter, scaffolder, plasterer, …). No trade-specific expense average exists,
 * so the engine falls back to DEFAULT_EXPENSE_RATE — kept out of
 * TRADE_EXPENSE_RATES on purpose. Listed last in TRADES so the named trades
 * lead the picker.
 *
 * Exported by NAME, not just reachable through `getTradeById("other")`, because
 * the landing page mounts the calculator without asking for a trade (Rich,
 * 4 Sep 2026: "There is no need for trade selection or location") and so needs a
 * non-optional `Trade` at that call site. A lookup there would hand the page a
 * `Trade | undefined` and invite either a throw or a silent wrong-trade
 * fallback, both worse than a named constant.
 */
export const CATCH_ALL_TRADE: Trade = {
  id: "other",
  slug: "other-tax-calculator",
  name: "subcontractor",
  plural: "any other trade",
  headline: "Any CIS trade — how much tax are you owed back?",
  subhead:
    "Window fitter, scaffolder, plasterer — whatever you do, if CIS came off your pay you've likely overpaid. Check your estimate in 60 seconds.",
};

export const TRADES: readonly Trade[] = [
  {
    id: "plumber",
    slug: "plumber-tax-calculator",
    name: "plumber",
    plural: "plumbers",
    headline: "Plumbers — how much CIS tax are you owed back?",
    subhead:
      "Most subcontractor plumbers overpay through CIS. Check your estimate in 60 seconds.",
  },
  {
    id: "electrician",
    slug: "electrician-tax-calculator",
    name: "electrician",
    plural: "electricians",
    headline: "Electricians — claim back the CIS tax you overpaid",
    subhead:
      "20% gets knocked off your pay before you see it. A chunk of that is usually yours to reclaim.",
  },
  {
    id: "roofer",
    slug: "roofer-tax-calculator",
    name: "roofer",
    plural: "roofers",
    headline: "Roofers — your CIS tax refund, estimated free",
    subhead:
      "High tools-and-travel costs mean roofers are often owed more than they think.",
  },
  {
    id: "brickie",
    slug: "brickie-tax-calculator",
    name: "bricklayer",
    plural: "bricklayers",
    headline: "Bricklayers — see your CIS refund estimate",
    subhead:
      "If you're CIS-registered and self-employed, you've likely overpaid. Find out by how much.",
  },
  {
    id: "groundworker",
    slug: "groundworker-tax-calculator",
    name: "groundworker",
    plural: "groundworkers",
    headline: "Groundworkers — how big is your CIS refund?",
    subhead:
      "Heavy plant, travel and gear add up. Conservative estimate, no jargon.",
  },
  // Referenced, not repeated: the catch-all is defined once above so that
  // `getTradeById("other")` and CATCH_ALL_TRADE can never describe different
  // trades. Still last, so the named trades lead the picker.
  CATCH_ALL_TRADE,
] as const;

const BY_SLUG = new Map(TRADES.map((t) => [t.slug, t]));
const BY_ID = new Map(TRADES.map((t) => [t.id, t]));

export function getTradeBySlug(slug: string): Trade | undefined {
  return BY_SLUG.get(slug);
}

export function getTradeById(id: string): Trade | undefined {
  return BY_ID.get(id);
}

export function allTradeSlugs(): string[] {
  return TRADES.map((t) => t.slug);
}
