/**
 * Shared template for the programmatic-SEO trade pages.
 *
 * BOTH routes render this one component:
 *   - canonical  `/{trade}-tax-calculator`            → `town` undefined
 *   - town variant `/{trade}-tax-calculator/{town}`   → `town` provided
 *
 * Sections are tagged FIXED / TRADE / TOWN to make the content axis obvious:
 *   FIXED — identical on every page (header, trust strip, how-it-works, CTA, footer)
 *   TRADE — varies by trade (hero, claimables, worked example, FAQs, defaults)
 *   TOWN  — only on a town page (hero town interpolation, local block)
 *
 * Server component: it composes mostly server-rendered sections; only the
 * calculator subtree (and the FAQ accordion) cross into client land.
 */

import { PageView } from "@/components/analytics/PageView";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import type {
  TownContent,
  TownLink,
  TradeContent,
  TradeLink,
} from "@/lib/content/types";
import { AreasWeCover } from "./AreasWeCover";
import { CalculatorSection } from "./CalculatorSection";
import { FaqSection } from "./FaqSection";
import { FinalCta } from "./FinalCta";
import { Hero } from "./Hero";
import { HowItWorks } from "./HowItWorks";
import { LocalBlock } from "./LocalBlock";
import { OtherTrades } from "./OtherTrades";
import { TrustStripFixed } from "./TrustStripFixed";
import { WhatYouCanClaim } from "./WhatYouCanClaim";
import { WorkedExample } from "./WorkedExample";

export function TradeCalculatorPage({
  content,
  town,
  paperPostEnabled,
  accountsEnabled,
  areas,
  trades,
}: {
  content: TradeContent;
  /** Present on the town variant; omit for the canonical trade page. */
  town?: TownContent;
  /** Staging-only paper-post gate — evaluated server-side in page.tsx and threaded
   *  to the calculator (never read from client env). Absent ⇒ off. */
  paperPostEnabled?: boolean;
  /** Same server-side-only treatment as paperPostEnabled — see Calculator. */
  accountsEnabled?: boolean;
  /** Published towns for the internal-link section. Fetched in page.tsx and
   *  prop-drilled, so this template stays a pure render with no data access. */
  areas?: TownLink[];
  /** Published trades for the cross-trade links. Fetched only by the TOWN route —
   *  the canonical page holds no town to link across, and the footer already
   *  covers trade-level linking, so it passes nothing. */
  trades?: TradeLink[];
}) {
  const { trade } = content;
  const townName = town?.displayName;

  return (
    <main className="relative min-h-dvh overflow-hidden">
      {/* Signature glow — anchored to the very top so it sits behind the navbar
          too, not just the hero below it (matches the homepage). */}
      <div
        aria-hidden
        className="tb-glow pointer-events-none absolute inset-x-0 top-0 h-[540px]"
      />

      {/*
        0 · Landing-page visit — renders nothing.

        Mounted HERE rather than in the root layout on purpose: this event is the
        denominator for cost-per-visit against Meta spend, and the ads point at
        trade and town pages. Counting /about, /privacy, /login and the admin
        shell would inflate it and silently deflate every rate computed against
        it. `town?.id` is the town SLUG, matching what CalculatorSection threads
        to the calculator's own events so the two agree.
      */}
      <PageView product={trade.id} source={trade.slug} town={town?.id} />

      {/* 1 · Header — FIXED */}
      <Navbar />

      {/* 2 · Hero — TRADE (+TOWN) */}
      <Hero
        headline={content.heroHeadline}
        subhead={content.heroSubhead}
        tradePlural={trade.plural}
        town={townName}
      />

      {/* 3 · Trust strip — FIXED */}
      <TrustStripFixed />

      {/* 4 · Calculator widget — engine FIXED, defaults TRADE (£ figure GATED) */}
      <CalculatorSection
        trade={trade}
        town={town?.id}
        paperPostEnabled={paperPostEnabled}
        accountsEnabled={accountsEnabled}
      />

      {/* 5 · What you can claim — TRADE */}
      <WhatYouCanClaim tradeName={trade.name} expenses={content.expenses} />

      {/* 6 · Worked example — TRADE (GATED identically to the calculator) */}
      <WorkedExample trade={trade} />

      {/* 7 · Local block — TOWN (omitted entirely on the canonical page) */}
      {town && <LocalBlock town={town} />}

      {/* 7b · Areas we cover — TOWN LINKS (the only crawl path to a town page) */}
      <AreasWeCover
        tradeSlug={trade.slug}
        towns={areas ?? []}
        currentTownId={town?.id}
      />

      {/* 7c · Other trades in this town — CROSS-TRADE TOWN LINKS.
          Town pages only: without a town there is nothing to hold fixed, and the
          footer already links every trade's canonical page. */}
      {town && (
        <OtherTrades
          currentTradeId={trade.id}
          currentTradeName={trade.name}
          townId={town.id}
          townDisplayName={town.displayName}
          trades={trades ?? []}
        />
      )}

      {/* 8 · How it works — FIXED */}
      <HowItWorks />

      {/* 9 · FAQ — TRADE + FIXED */}
      <FaqSection faqs={content.faqs} />

      {/* 10 · Final CTA — FIXED */}
      <FinalCta />

      {/* 11 · Footer — FIXED */}
      <Footer />
    </main>
  );
}
