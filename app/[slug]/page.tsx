import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { allTradeSlugs, getTradeBySlug, TRADES } from "@/config/trades";
import { Calculator } from "@/components/Calculator";
import { TradePhoto } from "@/components/TradePhoto";
import { TrustStrip } from "@/components/TrustStrip";

// One static page per trade; anything else 404s.
export const dynamicParams = false;

export function generateStaticParams() {
  return allTradeSlugs().map((slug) => ({ slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const trade = getTradeBySlug(slug);
  if (!trade) return {};
  return {
    title: `${trade.headline} | Quibo`,
    description: trade.subhead,
  };
}

export default async function TradePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const trade = getTradeBySlug(slug);
  if (!trade) notFound();

  return (
    <main
      data-accent="amber"
      className="relative min-h-dvh overflow-hidden"
    >
      {/* Accent glow behind the hero */}
      <div
        aria-hidden
        className="tb-glow pointer-events-none absolute inset-x-0 top-0 h-[420px]"
      />

      <div className="relative mx-auto w-full max-w-5xl px-5 py-10 sm:py-16">
        {/* Wordmark */}
        <div className="flex items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- fixed-size static brand SVG; next/image adds no value and would need dangerouslyAllowSVG */}
          <img src="/brandmark.svg" alt="" className="h-8 w-8" />
          <span className="text-lg font-bold tracking-tight">Quibo</span>
        </div>

        <div className="mt-10 grid items-start gap-8 lg:grid-cols-2 lg:gap-12">
          {/* Left: headline + photo + trust */}
          <div>
            {/* Sole per-trade colour touch: the page is amber-dominant, this
                pill carries the trade's accent (pink/green) as a sparing
                "some cases" accent. */}
            <span
              data-accent={trade.accent}
              className="inline-block rounded-full border border-[var(--accent-text)]/30 px-3 py-1 text-xs font-semibold uppercase tracking-widest text-[var(--accent-text)]"
            >
              CIS refund · {trade.plural}
            </span>
            <h1 className="mt-4 text-4xl font-bold sm:text-5xl">
              {trade.headline}
            </h1>
            <p className="mt-4 max-w-md text-lg text-[var(--color-slate-light)]">
              {trade.subhead}
            </p>

            <div className="mt-7 aspect-[4/3] w-full overflow-hidden rounded-[var(--radius-card)] sm:aspect-[16/10]">
              <TradePhoto alt={trade.photoAlt} />
            </div>

            <div className="mt-7">
              <TrustStrip />
            </div>
          </div>

          {/* Right: calculator widget */}
          <div className="lg:sticky lg:top-10">
            <Calculator trade={trade} />
          </div>
        </div>

        {/* Other trades */}
        <div className="mt-16 border-t border-[var(--color-border)] pt-8">
          <h2 className="text-sm font-semibold uppercase tracking-widest text-[var(--color-slate-light)]">
            Other trades
          </h2>
          <div className="mt-4 flex flex-wrap gap-3">
            {TRADES.filter((t) => t.id !== trade.id).map((t) => (
              <a
                key={t.id}
                href={`/${t.slug}`}
                className="tb-pill border border-[var(--color-border)] px-4 py-2 text-sm font-medium capitalize transition hover:border-[var(--accent)] hover:text-[var(--accent-text)]"
              >
                {t.plural}
              </a>
            ))}
          </div>
        </div>

        <footer className="mt-12 text-xs text-[var(--color-slate-light)]/70">
          Figures shown are conservative estimates, not tax advice or a
          guarantee. You can claim a CIS refund yourself for free at gov.uk.
        </footer>
      </div>
    </main>
  );
}
