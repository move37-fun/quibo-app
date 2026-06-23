/**
 * Trades config — the single list that drives:
 *   - the static routes (`/[slug]`, one page per trade)
 *   - each trade's "skin" (headline, accent, copy)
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
  /** Brand accent for this trade's skin — one of the three Quibo hues
   *  (amber / pink / green). See config/theme.ts and globals.css. */
  accent: "amber" | "pink" | "green";
  /** Short alt text used by the <TradePhoto> placeholder slot. */
  photoAlt: string;
}

export const TRADES: readonly Trade[] = [
  {
    id: "plumber",
    slug: "plumber-tax-calculator",
    name: "plumber",
    plural: "plumbers",
    headline: "Plumbers — how much CIS tax are you owed back?",
    subhead: "Most subcontractor plumbers overpay through CIS. Check your estimate in 60 seconds.",
    accent: "green",
    photoAlt: "A real plumber on site — photo placeholder",
  },
  {
    id: "electrician",
    slug: "electrician-tax-calculator",
    name: "electrician",
    plural: "electricians",
    headline: "Electricians — claim back the CIS tax you overpaid",
    subhead: "20% gets knocked off your pay before you see it. A chunk of that is usually yours to reclaim.",
    accent: "amber",
    photoAlt: "A real electrician on site — photo placeholder",
  },
  {
    id: "roofer",
    slug: "roofer-tax-calculator",
    name: "roofer",
    plural: "roofers",
    headline: "Roofers — your CIS tax refund, estimated free",
    subhead: "High tools-and-travel costs mean roofers are often owed more than they think.",
    accent: "pink",
    photoAlt: "A real roofer on site — photo placeholder",
  },
  {
    id: "brickie",
    slug: "brickie-tax-calculator",
    name: "bricklayer",
    plural: "bricklayers",
    headline: "Bricklayers — see your CIS refund estimate",
    subhead: "If you're CIS-registered and self-employed, you've likely overpaid. Find out by how much.",
    accent: "amber",
    photoAlt: "A real bricklayer on site — photo placeholder",
  },
  {
    id: "groundworker",
    slug: "groundworker-tax-calculator",
    name: "groundworker",
    plural: "groundworkers",
    headline: "Groundworkers — how big is your CIS refund?",
    subhead: "Heavy plant, travel and gear add up. Conservative estimate, no jargon.",
    accent: "green",
    photoAlt: "A real groundworker on site — photo placeholder",
  },
  {
    // Catch-all for any CIS subcontractor whose trade isn't listed above
    // (window fitter, scaffolder, plasterer, …). No trade-specific expense
    // average exists, so the engine falls back to DEFAULT_EXPENSE_RATE — kept
    // out of TRADE_EXPENSE_RATES on purpose. Listed last so the named trades
    // lead the picker.
    id: "other",
    slug: "other-tax-calculator",
    name: "subcontractor",
    plural: "any other trade",
    headline: "Any CIS trade — how much tax are you owed back?",
    subhead:
      "Window fitter, scaffolder, plasterer — whatever you do, if CIS came off your pay you've likely overpaid. Check your estimate in 60 seconds.",
    accent: "pink",
    photoAlt: "A CIS subcontractor on site — photo placeholder",
  },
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
