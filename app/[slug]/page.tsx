import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { allTradeSlugs, getTradeBySlug, TRADES } from "@/config/trades";
import { Calculator } from "@/components/Calculator";
import { TrustStrip } from "@/components/TrustStrip";
import { Badge } from "@/components/ui/badge";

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
    <main className="relative min-h-dvh overflow-hidden">
      {/* Brand glow behind the hero */}
      <div
        aria-hidden
        className="tb-glow pointer-events-none absolute inset-x-0 top-0 h-[420px]"
      />

      <div className="relative mx-auto w-full max-w-5xl px-5 py-10 sm:py-16">
        {/* Wordmark — links home */}
        <Link href="/" className="flex w-fit items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- fixed-size static brand SVG; next/image adds no value and would need dangerouslyAllowSVG */}
          <img src="/brandmark.svg" alt="Quibo home" className="h-8 w-8" />
          <span className="text-lg font-bold tracking-tight">Quibo</span>
        </Link>

        <div className="mt-10 grid items-start gap-8 lg:grid-cols-2 lg:gap-12">
          {/* Left: headline + trust */}
          <div>
            <Badge
              variant="outline"
              className="border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold uppercase tracking-widest"
            >
              CIS refund · {trade.plural}
            </Badge>
            <h1 className="mt-4 text-4xl font-bold sm:text-5xl">
              {trade.headline}
            </h1>
            <p className="text-muted-foreground mt-4 max-w-md text-lg">
              {trade.subhead}
            </p>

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
        <div className="border-border mt-16 border-t pt-8">
          <h2 className="text-muted-foreground text-sm font-semibold uppercase tracking-widest">
            Other trades
          </h2>
          <div className="mt-4 flex flex-wrap gap-3">
            {TRADES.filter((t) => t.id !== trade.id).map((t) => (
              <Badge
                key={t.id}
                asChild
                variant="outline"
                className="hover:border-primary hover:text-primary px-4 py-2 text-sm font-medium capitalize transition"
              >
                <a href={`/${t.slug}`}>{t.plural}</a>
              </Badge>
            ))}
          </div>
        </div>

        <footer className="text-muted-foreground/70 mt-12 text-xs">
          Figures shown are conservative estimates, not tax advice or a
          guarantee. You can claim a CIS refund yourself for free at gov.uk.
        </footer>
      </div>
    </main>
  );
}
