import type { Metadata } from "next";
import { TRADES } from "@/config/trades";

export const metadata: Metadata = {
  title: "Quibo — CIS tax refund calculators",
  description:
    "Free, conservative CIS refund estimates for UK tradespeople. Pick your trade.",
};

export default function Home() {
  return (
    <main className="relative mx-auto min-h-dvh w-full max-w-3xl px-5 py-16">
      <div
        aria-hidden
        className="tb-glow pointer-events-none absolute inset-x-0 top-0 h-[360px]"
      />
      <div className="relative">
        <div className="flex items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- fixed-size static brand SVG; next/image adds no value and would need dangerouslyAllowSVG */}
          <img src="/brandmark.svg" alt="" className="h-8 w-8" />
          <span className="text-lg font-bold tracking-tight">Quibo</span>
        </div>

        <h1 className="mt-10 text-4xl font-bold sm:text-5xl">
          How much CIS tax are you owed back?
        </h1>
        <p className="mt-4 max-w-xl text-lg text-[var(--color-slate-light)]">
          Pick your trade for a free, conservative estimate. Flat fee, never a
          cut. Refund straight to your account.
        </p>

        <div className="mt-10 grid gap-3 sm:grid-cols-2">
          {TRADES.map((t) => (
            <a
              key={t.id}
              href={`/${t.slug}`}
              data-accent={t.accent}
              className="group flex items-center justify-between rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-paper)] p-5 shadow-sm shadow-black/5 transition hover:border-[var(--accent)] hover:shadow-md"
            >
              <span className="text-xl font-semibold capitalize">
                {t.plural}
              </span>
              <span className="text-[var(--accent-text)] transition group-hover:translate-x-1">
                →
              </span>
            </a>
          ))}
        </div>

        <footer className="mt-12 text-xs text-[var(--color-slate-light)]/70">
          Estimates only, not tax advice. You can claim a CIS refund yourself for
          free at gov.uk.
        </footer>
      </div>
    </main>
  );
}
