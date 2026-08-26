/**
 * pSEO content loader (server-side only).
 *
 * Fetches trade/region/town editorial content from Supabase via the service-role
 * client. When Supabase isn't configured (local dev without `.dev.vars`) it falls
 * back to `config/trades.ts` so the canonical trade pages still render — the same
 * graceful-degradation pattern as `lib/leads/store.ts` / `lib/events/store.ts`.
 *
 * NO tax figures pass through here. The trade-average expense % is read straight
 * from `config/trade-rates.ts` in the page/calculator, never from Supabase.
 */

import "server-only";
import { getTradeBySlug, type Trade } from "@/config/trades";
import { getServiceSupabase } from "@/lib/supabase/server";
import type {
  RegionContent,
  TownContent,
  TownLink,
  TradeContent,
  TradeExpense,
  TradeFaq,
  TradeLink,
} from "./types";

/** The literal suffix every trade URL carries, e.g. `electrician-tax-calculator`. */
const SLUG_SUFFIX = "-tax-calculator";

/** Safe id shape — lower-case kebab-case only. Rejects anything that could carry
 *  PostgREST filter syntax (commas, dots, parens) into the `.or()` FAQ query. */
const SAFE_ID = /^[a-z0-9-]+$/;

/** Derive the trade id ("electrician") from a full route slug, or null if the
 *  slug doesn't carry the expected suffix or isn't a safe kebab-case id. */
export function tradeIdFromSlug(slug: string): string | null {
  if (!slug.endsWith(SLUG_SUFFIX)) return null;
  const id = slug.slice(0, -SLUG_SUFFIX.length);
  if (id.length === 0 || !SAFE_ID.test(id)) return null;
  return id;
}

/** The canonical URL slug for a trade id. */
export function slugForTradeId(id: string): string {
  return `${id}${SLUG_SUFFIX}`;
}

/* ---- Supabase row shapes (snake_case, as stored) -------------------------- */

interface TradeRow {
  id: string;
  display_name: string;
  display_plural: string;
  hero_headline: string;
  hero_subhead: string;
  intro_body: string | null;
  is_published: boolean;
}

interface ExpenseRow {
  label: string;
  description: string | null;
}

interface FaqRow {
  question: string;
  answer: string;
}

interface TownRow {
  id: string;
  display_name: string;
  is_published: boolean;
  local_intro: string | null;
  region: RegionRow | RegionRow[] | null;
}

interface RegionRow {
  display_name: string;
  local_block: string | null;
  local_stat_1: string | null;
  local_stat_2: string | null;
}

interface TownLinkRow {
  id: string;
  display_name: string;
  is_priority: boolean;
  region_id: string;
  region: { display_name: string } | { display_name: string }[] | null;
}

/** Narrower than TradeRow on purpose: cross-trade links need only the id (to
 *  derive the slug and exclude the current trade) and the display plural. */
interface TradeLinkRow {
  id: string;
  display_plural: string;
}

/* ---- Mappers -------------------------------------------------------------- */

/** Build the engine-facing Trade from a Supabase trade row. `headline`/`subhead`
 *  satisfy the Trade type but the calculator only consumes id/slug/name/plural. */
function tradeFromRow(row: TradeRow): Trade {
  return {
    id: row.id,
    slug: slugForTradeId(row.id),
    name: row.display_name,
    plural: row.display_plural,
    headline: row.hero_headline,
    subhead: row.hero_subhead,
  };
}

function regionFromRow(row: RegionRow): RegionContent {
  return {
    displayName: row.display_name,
    localBlock: row.local_block,
    localStat1: row.local_stat_1,
    localStat2: row.local_stat_2,
  };
}

/* ---- Config fallback (no Supabase) ---------------------------------------- */

/** Synthesize TradeContent from the static trades config so canonical pages still
 *  render in local dev. No expenses/FAQs exist in config, so those are empty; the
 *  page treats `is_published` as true here (config trades are always "live"). */
function tradeContentFromConfig(slug: string): TradeContent | null {
  const trade = getTradeBySlug(slug);
  if (!trade) return null;
  return {
    trade,
    heroHeadline: trade.headline,
    heroSubhead: trade.subhead,
    introBody: null,
    expenses: [],
    faqs: [],
    isPublished: true,
  };
}

/* ---- Public API ----------------------------------------------------------- */

/** Surface a Supabase query error as a thrown 500 instead of a silent null/404.
 *  An auth/infra failure (e.g. a 401 from a rotated key) must never masquerade as
 *  "content not found" — that hid a multi-day outage. A missing ROW is still null.
 *  Exported so the sitemap shares one definition of "an infra error is fatal". */
export function throwOnQueryError(
  scope: string,
  error: { message: string } | null,
): void {
  if (error)
    throw new Error(`[content] ${scope} fetch failed: ${error.message}`);
}

/**
 * Load a trade's page content by full route slug (e.g. "electrician-tax-calculator").
 * Returns null when the slug is malformed or the trade doesn't exist. When Supabase
 * is unconfigured, falls back to the static trades config.
 */
export async function getTradeContent(
  slug: string,
): Promise<TradeContent | null> {
  const tradeId = tradeIdFromSlug(slug);
  if (!tradeId) return null;

  const client = getServiceSupabase();
  if (!client) return tradeContentFromConfig(slug);

  const { data: tradeRow, error } = await client
    .from("trades")
    .select(
      "id, display_name, display_plural, hero_headline, hero_subhead, intro_body, is_published",
    )
    .eq("id", tradeId)
    .maybeSingle<TradeRow>();

  throwOnQueryError("trades", error);
  if (!tradeRow) return null;

  // Expenses (ordered) and FAQs (shared trade_id IS NULL + this trade), fetched
  // in parallel. FAQs come back ordered by sort_order so shared + trade entries
  // interleave by their intended position.
  const [expensesRes, faqsRes] = await Promise.all([
    client
      .from("trade_expenses")
      .select("label, description")
      .eq("trade_id", tradeId)
      .order("sort_order", { ascending: true }),
    client
      .from("trade_faqs")
      .select("question, answer")
      .or(`trade_id.eq.${tradeId},trade_id.is.null`)
      .order("sort_order", { ascending: true }),
  ]);

  // Same treatment for the sub-fetches: a 401/infra error here must not render a
  // page with silently-empty expenses/FAQs (the `?? []` below would hide it).
  throwOnQueryError("trade_expenses", expensesRes.error);
  throwOnQueryError("trade_faqs", faqsRes.error);

  const expenses: TradeExpense[] = (
    (expensesRes.data as ExpenseRow[] | null) ?? []
  ).map((e) => ({ label: e.label, description: e.description }));

  const faqs: TradeFaq[] = ((faqsRes.data as FaqRow[] | null) ?? []).map(
    (f) => ({
      question: f.question,
      answer: f.answer,
    }),
  );

  return {
    trade: tradeFromRow(tradeRow),
    heroHeadline: tradeRow.hero_headline,
    heroSubhead: tradeRow.hero_subhead,
    introBody: tradeRow.intro_body,
    expenses,
    faqs,
    isPublished: tradeRow.is_published,
  };
}

/**
 * Load a town (and its region) by id, e.g. "newcastle". Returns null when the
 * town doesn't exist or Supabase isn't configured (town pages require Supabase —
 * there's no static config fallback for geography).
 */
export async function getTownContent(
  townId: string,
): Promise<TownContent | null> {
  if (!SAFE_ID.test(townId)) return null;
  const client = getServiceSupabase();
  if (!client) return null;

  const { data, error } = await client
    .from("towns")
    .select(
      // source_note is intentionally NOT selected — it's an internal audit field
      // that must never reach the page (see RegionContent in lib/content/types.ts).
      "id, display_name, is_published, local_intro, region:regions(display_name, local_block, local_stat_1, local_stat_2)",
    )
    .eq("id", townId)
    .maybeSingle<TownRow>();

  throwOnQueryError("towns", error);
  if (!data) return null;

  // Supabase types an embedded to-one relation as an array; normalise to one row.
  const regionRow = Array.isArray(data.region) ? data.region[0] : data.region;
  if (!regionRow) return null;

  return {
    id: data.id,
    displayName: data.display_name,
    isPublished: data.is_published,
    localIntro: data.local_intro,
    region: regionFromRow(regionRow),
  };
}

/**
 * Every published town, for the "areas we cover" internal links.
 *
 * These links are what makes a town page reachable at all: nothing else in the
 * app links to one, and `generated_pages` rows do not create a crawl path. So a
 * query error THROWS rather than returning `[]` — a silently empty list would
 * break exactly the internal linking this exists to provide, and it would look
 * like a design choice rather than an outage.
 *
 * Sorted in TypeScript rather than by three chained `.order()` calls: the
 * ordering is presentational, and keeping one terminal in the query keeps this
 * testable with the same fake client shape as everything else in this module.
 */
export async function listPublishedTowns(): Promise<TownLink[]> {
  const client = getServiceSupabase();
  if (!client) return [];

  const { data, error } = await client
    .from("towns")
    .select(
      // source_note is intentionally NOT selected — see the note on RegionContent.
      "id, display_name, is_priority, region_id, region:regions(display_name)",
    )
    .eq("is_published", true)
    .order("region_id", { ascending: true });

  throwOnQueryError("towns list", error);

  // Carry is_priority through as a sort key, then map it away below — it isn't
  // part of TownLink, which only needs each town's own + region's display name.
  const towns = ((data as TownLinkRow[] | null) ?? []).flatMap((row) => {
    // Supabase types an embedded to-one relation as an array; normalise to one row.
    const region = Array.isArray(row.region) ? row.region[0] : row.region;
    // No region row means no group and no heading — skip rather than render
    // "In undefined". towns.region_id is NOT NULL, so this is an integrity guard.
    if (!region) return [];
    return [
      {
        id: row.id,
        displayName: row.display_name,
        regionId: row.region_id,
        regionDisplayName: region.display_name,
        isPriority: row.is_priority,
      },
    ];
  });

  // Region, then priority city first, then alphabetical.
  towns.sort(
    (a, b) =>
      a.regionId.localeCompare(b.regionId) ||
      Number(b.isPriority) - Number(a.isPriority) ||
      a.displayName.localeCompare(b.displayName),
  );

  // Built explicitly (rather than destructuring `isPriority` off into a discarded
  // binding) so Biome's noUnusedVariables has nothing to flag and TownLink's shape
  // stays exactly the four documented fields.
  return towns.map((t) => ({
    id: t.id,
    displayName: t.displayName,
    regionId: t.regionId,
    regionDisplayName: t.regionDisplayName,
  }));
}

/**
 * Every published trade, for the town pages' cross-trade links.
 *
 * Reads `trades.is_published` rather than the static TRADES config on purpose.
 * The slug is derivable from config, but publish state is NOT — it lives only in
 * Supabase, and app/[slug]/[town]/page.tsx 404s on it. Linking from config would
 * therefore emit links that look valid and 404, on every town page at once. The
 * sitemap makes the same choice for the same reason (lib/content/sitemap.ts).
 *
 * THROWS on a query error, matching listPublishedTowns: a silently empty list
 * would remove the whole section and read as a design choice rather than an
 * outage. This adds no new failure surface — the town page already fails when
 * the `trades` query fails, since getTradeContent reads the same table.
 *
 * Ordered by id in the query, so the render order is stable across requests
 * rather than whatever Postgres returns.
 */
export async function listPublishedTrades(): Promise<TradeLink[]> {
  const client = getServiceSupabase();
  if (!client) return [];

  const { data, error } = await client
    .from("trades")
    .select("id, display_plural")
    .eq("is_published", true)
    .order("id", { ascending: true });

  throwOnQueryError("trades list", error);

  return ((data as TradeLinkRow[] | null) ?? []).map((row) => ({
    id: row.id,
    slug: slugForTradeId(row.id),
    plural: row.display_plural,
  }));
}
