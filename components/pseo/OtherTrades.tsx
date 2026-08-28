/** Section 7c — Other trades in this town. CROSS-TRADE TOWN LINKS.
 *
 *  The missing hop in the internal link graph: /plumber-tax-calculator/bolton
 *  had no route to /electrician-tax-calculator/bolton. The footer links every
 *  trade's CANONICAL page from everywhere, so trade-level linking already
 *  existed — what did not was the town-scoped version, which is the only one
 *  that keeps you in the same place while changing what you do.
 *
 *  TOWN PAGES ONLY. On the canonical page there is no town to hold fixed, and
 *  the footer already covers that axis; TradeCalculatorPage renders this only
 *  when a town is present, the same way it gates LocalBlock.
 *
 *  The trades arrive from Supabase (listPublishedTrades), NOT from
 *  config/trades.ts. The slug is in config but publish state is not, and the
 *  town route 404s on it — so a config-sourced list would emit links that look
 *  valid and 404, on every town page at once.
 *
 *  Roughly five links per page, deliberately: the same reasoning that made
 *  AreasWeCover show regional siblings rather than all 55 towns. Five
 *  topically-adjacent links read as navigation; a full cross-product reads as a
 *  link farm.
 */

import Link from "next/link";
import type { TradeLink } from "@/lib/content/types";

/** The catch-all trade from config/trades.ts. Its `name` is "subcontractor",
 *  which makes the standard "Not a {trade}?" heading wrong — everyone on that
 *  page IS a subcontractor, they just aren't one of the named trades. Matches
 *  the existing literal in components/contact/ContactForm.tsx. */
const CATCH_ALL_TRADE_ID = "other";

export function OtherTrades({
  currentTradeId,
  currentTradeName,
  townId,
  townDisplayName,
  trades,
}: {
  /** Trade id of the page being rendered, e.g. "plumber" — excluded from the list. */
  currentTradeId: string;
  /** Lowercase singular display name, e.g. "plumber", for the heading. */
  currentTradeName: string;
  /** Town slug / URL segment, e.g. "bolton" — held fixed across every link. */
  townId: string;
  /** Town display name, e.g. "Bolton". */
  townDisplayName: string;
  /** Every published trade, including the current one (filtered out here). */
  trades: TradeLink[];
}) {
  const others = trades.filter((t) => t.id !== currentTradeId);

  // Nothing to offer — one published trade, or an unconfigured Supabase. Skip
  // rather than render a heading with no links under it.
  if (others.length === 0) return null;

  const heading =
    currentTradeId === CATCH_ALL_TRADE_ID
      ? `Find your trade in ${townDisplayName}`
      : `Not a ${currentTradeName}?`;

  return (
    <section className="mx-auto w-full max-w-3xl px-5 py-14">
      <h2 className="text-2xl font-bold sm:text-3xl">{heading}</h2>
      <p className="text-muted-foreground mt-2 text-sm">
        Same calculator, same {townDisplayName} — pick the trade that fits.
      </p>
      <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm">
        {others.map((trade) => (
          <li key={trade.id}>
            {/*
              first-letter:uppercase, NOT the footer's `capitalize`: the plural
              for the catch-all trade is "any other trade", and `capitalize`
              uppercases EVERY word ("Any Other Trade In Bolton"). Sentence case
              is the only rule that holds for both a one-word and a three-word
              plural.
            */}
            <Link
              className="underline underline-offset-4 first-letter:uppercase"
              href={`/${trade.slug}/${townId}`}
            >
              {trade.plural} in {townDisplayName}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
