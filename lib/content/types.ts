/**
 * Content types for the programmatic-SEO trade/town pages.
 *
 * These describe EDITORIAL + GEOGRAPHY data only — hero copy, expense bullets,
 * FAQs, regions and towns. They carry NO tax figures: the trade-average expense %
 * lives in code (config/trade-rates.ts) behind its sign-off gate, never here.
 */

import type { Trade } from "@/config/trades";

/** One "what you can claim" bullet for a trade. */
export interface TradeExpense {
  label: string;
  /** Optional one-line elaboration shown under the label. */
  description?: string | null;
}

/** One FAQ entry (shared or trade-specific). */
export interface TradeFaq {
  question: string;
  answer: string;
}

/**
 * Everything the page template needs for a trade. `trade` is the engine-facing
 * {@link Trade} (id/slug/name/plural) the calculator consumes; the rest is
 * editorial content sourced from Supabase (or the config fallback in local dev).
 */
export interface TradeContent {
  /** Engine-facing trade identity for the calculator widget. */
  trade: Trade;
  /** Hero h1 — may contain a `{town}` token to interpolate on town pages. */
  heroHeadline: string;
  /** Hero subhead under the h1. */
  heroSubhead: string;
  /** Optional intro paragraph. */
  introBody?: string | null;
  /** Ordered "what you can claim" bullets. */
  expenses: TradeExpense[];
  /** Shared (trade_id null) + trade-specific FAQs, already merged by sort_order. */
  faqs: TradeFaq[];
  /** Publish gate — the canonical page 404s unless this is true. */
  isPublished: boolean;
}

/**
 * Region copy used by the town-page "local block".
 *
 * Note: the `source_note` DB column is deliberately NOT surfaced here. It's an
 * internal audit field (tracks that the stats are still unsourced placeholders)
 * and must NEVER reach the page — so it's never selected into this model. Keeping
 * it off the type makes "never renders" a compile-time guarantee, not a convention.
 */
export interface RegionContent {
  /** e.g. "the North East" — drops straight into a sentence. */
  displayName: string;
  localBlock?: string | null;
  localStat1?: string | null;
  localStat2?: string | null;
}

/** A town + its region, for the town-variant page. */
export interface TownContent {
  /** Town slug / id, e.g. "newcastle". */
  id: string;
  /** Display name, e.g. "Newcastle". */
  displayName: string;
  /** Publish gate — the town page 404s unless this AND the trade are published. */
  isPublished: boolean;
  /** Optional town-specific intro, rendered above the region block. Nullable so
   *  a town with no bespoke copy still renders correctly. */
  localIntro?: string | null;
  /** Region this town rolls up to (source of the local block). */
  region: RegionContent;
}

/**
 * A published town reduced to what internal linking needs: its own identity plus
 * its region's, for grouping and for the "In {region}" heading.
 *
 * Note this is the ONE place a region's display name reaches the page — the town
 * page's local block renders only the region's prose and stats.
 */
export interface TownLink {
  /** Town slug / URL segment, e.g. "newcastle". */
  id: string;
  /** Display name, e.g. "Newcastle". */
  displayName: string;
  /** Region id, used only for grouping. */
  regionId: string;
  /** Region display name, e.g. "the North East" — reads inside a sentence. */
  regionDisplayName: string;
}

/**
 * A published trade reduced to what cross-trade linking needs.
 *
 * Deliberately sourced from Supabase rather than from `config/trades.ts`: the
 * slug lives in config, but PUBLISH STATE lives only in Supabase and the town
 * route 404s on it. A config-sourced link would therefore look valid while
 * pointing at a 404 — across every town page at once. Same reasoning as
 * lib/content/sitemap.ts, which derives from the same predicate the routes gate on.
 */
export interface TradeLink {
  /** Trade id, e.g. "electrician" — used to exclude the current trade. */
  id: string;
  /** Full trade slug, e.g. "electrician-tax-calculator". */
  slug: string;
  /** Display plural, e.g. "electricians" — the anchor text's subject. */
  plural: string;
}
