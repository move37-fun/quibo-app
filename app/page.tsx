import type { Metadata } from "next";
import { TRADES } from "@/config/trades";
import { TrustStrip } from "@/components/TrustStrip";

export const metadata: Metadata = {
  title: "Quibo — claim back the CIS tax you overpaid",
  description:
    "HMRC takes 20–30% off your pay at source, before your tools, fuel and van. Most CIS subcontractors overpay. Check your free, conservative refund estimate in 60 seconds.",
};

// What a typical CIS subcontractor can write off — drives the "what counts"
// grid. Copy mirrors the trade examples in the build brief.
const CLAIMABLE = [
  "Van & fuel",
  "Tools & equipment",
  "Work boots & PPE",
  "Phone & internet",
  "Mileage to sites",
  "Materials you fronted",
  "Workwear & washing it",
  "Use of home as office",
];

// The self-serve journey, condensed to four plain-English steps.
const STEPS = [
  {
    title: "Check your estimate",
    body: "Pick your trade, enter what you were paid. See what you could be owed in about a minute — free, no sign-up.",
  },
  {
    title: "Connect your bank or upload statements",
    body: "One secure connection via UK Open Banking, or upload your statements. Our AI reads every transaction and finds the expenses you can claim.",
  },
  {
    title: "Answer a few quick questions",
    body: "We only ask about the transactions we're unsure of — “was that £60 at the pump for work?” — then double-check nothing is over-claimed.",
  },
  {
    title: "Sign, submit, get paid",
    body: "You file your own claim and the refund lands in your account, usually within 3–6 weeks. We only charge once it's confirmed.",
  },
];

// Flat, no-win-no-fee tiers. Figures from the brief (pricing still under test).
const PLANS = [
  {
    name: "Last 2 years",
    price: "£99",
    blurb:
      "Connect your bank and we claim the most recent two tax years — where most refunds sit.",
    points: ["No-win, no-fee", "Charged only when your refund lands"],
    accent: "amber" as const,
    featured: false,
  },
  {
    name: "Full 4 years",
    price: "£299",
    blurb:
      "Go back the full four years HMRC allows. Older years are claimed from your uploaded statements.",
    points: [
      "No-win, no-fee",
      "Only charged if you're owed more than the fee",
    ],
    accent: "pink" as const,
    featured: true,
  },
];

const FAQS = [
  {
    q: "Am I actually owed anything?",
    a: "If you're CIS-registered and self-employed, 20–30% was deducted from your pay before any of your expenses or your tax-free allowance were counted. That's exactly why most subcontractors overpay. The only way to know your number is to check — it's free.",
  },
  {
    q: "What does it cost?",
    a: "A flat fee — £99 for the last two years or £299 for the full four. Never a percentage of your refund. It's no-win, no-fee: you're only charged once your refund is confirmed, and only if it's worth more than the fee.",
  },
  {
    q: "Does the money come to me?",
    a: "Always. The refund is paid straight into your own bank account by HMRC — we never take a cut from it or have it paid to us. You file the claim yourself; we're the software that prepares it.",
  },
  {
    q: "Is my bank data safe?",
    a: "Yes. We use FCA-regulated UK Open Banking — the same secure rails your banking app uses — and you stay in control of the connection. We're ICO-registered and we minimise and encrypt what we store.",
  },
  {
    q: "Could I just do this myself?",
    a: "You can — you can claim a CIS refund for free directly at gov.uk. Quibo does the digging, the maths and the paperwork for you, and keeps a full backup pack in case HMRC ever asks questions.",
  },
];

export default function Home() {
  return (
    <main className="relative min-h-dvh overflow-hidden">
      {/* Signature glow — anchored to the very top of the page so it sits
          behind the navbar too, not just the hero below it. */}
      <div
        aria-hidden
        className="tb-glow pointer-events-none absolute inset-x-0 top-0 h-[540px]"
      />

      {/* ── Header ──────────────────────────────────────────────── */}
      <header className="relative mx-auto flex w-full max-w-5xl items-center justify-between px-5 py-5">
        <div className="flex items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- fixed-size static brand SVG; next/image adds no value and would need dangerouslyAllowSVG */}
          <img src="/brandmark.svg" alt="" className="h-8 w-8" />
          <span className="text-lg font-bold tracking-tight">Quibo</span>
        </div>
        <a
          href="#trades"
          className="tb-btn px-4 py-2 text-sm sm:px-5 sm:text-[0.95rem]"
        >
          Check your refund
        </a>
      </header>

      {/* ── Hero ────────────────────────────────────────────────── */}
      <section className="relative">
        <div className="relative mx-auto w-full max-w-3xl px-5 pt-10 pb-4 text-center sm:pt-16">
          <span className="tb-pill inline-block border border-[var(--accent-text)]/30 px-3 py-1 text-xs font-semibold uppercase tracking-widest text-[var(--accent-text)]">
            CIS tax refunds for UK trades
          </span>

          <h1 className="mx-auto mt-6 max-w-2xl text-4xl font-bold sm:text-6xl">
            How much CIS tax are you owed back?
          </h1>

          <p className="mx-auto mt-5 max-w-xl text-lg text-[var(--color-slate-light)] sm:text-xl">
            HMRC takes 20–30% off your pay before you've counted a single tool,
            mile or tank of diesel. Most subcontractors overpay — check what
            you're owed in 60 seconds.
          </p>

          {/* The one hard number the brief says to lead with everywhere. */}
          <div className="mx-auto mt-8 inline-flex items-baseline gap-2 rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-paper)] px-5 py-3 shadow-sm shadow-black/5">
            <span className="text-sm text-[var(--color-slate-light)]">
              Typical refund
            </span>
            <span className="bg-[image:var(--brand-gradient)] bg-clip-text text-2xl font-bold text-transparent sm:text-3xl">
              £2,000–£3,000
            </span>
          </div>

          <div className="mt-8 flex flex-col items-center gap-5">
            <a
              href="#trades"
              className="tb-btn w-full max-w-xs px-6 py-3.5 text-base sm:w-auto"
            >
              Pick your trade →
            </a>
            {/* Balanced 2×2 grid (1 column on mobile) so the four points never
                wrap into a lopsided 3+1 / 2+1+1 layout. */}
            <TrustStrip className="mx-auto grid w-fit grid-cols-1 gap-x-8 gap-y-2.5 sm:grid-cols-2" />
          </div>
        </div>
      </section>

      {/* ── Trade picker ────────────────────────────────────────── */}
      <section
        id="trades"
        className="mx-auto w-full max-w-3xl scroll-mt-6 px-5 py-14"
      >
        <h2 className="text-2xl font-bold sm:text-3xl">Start with your trade</h2>
        <p className="mt-2 text-[var(--color-slate-light)]">
          Same conservative engine, examples tailored to your line of work.
        </p>

        <div className="mt-7 grid gap-3 sm:grid-cols-2">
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
      </section>

      {/* ── How it works ───────────────────────────────────────── */}
      <section className="border-t border-[var(--color-border)] bg-[var(--color-paper)]/40">
        <div className="mx-auto w-full max-w-3xl px-5 py-14">
          <h2 className="text-2xl font-bold sm:text-3xl">How it works</h2>
          <p className="mt-2 text-[var(--color-slate-light)]">
            You stay in control the whole way — we do the digging and the
            paperwork, you file your own claim.
          </p>

          <ol className="mt-8 grid gap-4 sm:grid-cols-2">
            {STEPS.map((step, i) => (
              <li
                key={step.title}
                className="rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-paper)] p-6 shadow-sm shadow-black/5"
              >
                <span className="tb-mark flex h-9 w-9 items-center justify-center rounded-full text-sm font-bold">
                  {i + 1}
                </span>
                <h3 className="mt-4 text-lg font-semibold">{step.title}</h3>
                <p className="mt-2 text-sm text-[var(--color-slate-light)]">
                  {step.body}
                </p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* ── What counts as an expense ──────────────────────────── */}
      <section className="mx-auto w-full max-w-3xl px-5 py-14">
        <h2 className="text-2xl font-bold sm:text-3xl">
          What counts as an expense
        </h2>
        <p className="mt-2 max-w-xl text-[var(--color-slate-light)]">
          The everyday costs of being on the tools come off your taxable profit.
          Most lads never claim half of them — that's where your refund hides.
        </p>

        <ul className="mt-7 flex flex-wrap gap-2.5">
          {CLAIMABLE.map((item) => (
            <li
              key={item}
              className="tb-pill flex items-center gap-2 border border-[var(--color-border)] bg-[var(--color-paper)] px-4 py-2 text-sm font-medium"
            >
              <span
                aria-hidden
                className="flex h-4 w-4 items-center justify-center rounded-full bg-[var(--accent)] text-[9px] font-bold text-[var(--accent-ink)]"
              >
                ✓
              </span>
              {item}
            </li>
          ))}
        </ul>
      </section>

      {/* ── Pricing ────────────────────────────────────────────── */}
      <section className="border-t border-[var(--color-border)] bg-[var(--color-paper)]/40">
        <div className="mx-auto w-full max-w-3xl px-5 py-14">
          <h2 className="text-2xl font-bold sm:text-3xl">
            One flat fee. Never a cut of your refund.
          </h2>
          <p className="mt-2 max-w-xl text-[var(--color-slate-light)]">
            No-win, no-fee. We only charge once HMRC confirms your refund — and
            only if it's worth more than the fee. Checking your estimate is
            always free.
          </p>

          <div className="mt-8 grid gap-4 sm:grid-cols-2">
            {PLANS.map((plan) => (
              <div
                key={plan.name}
                data-accent={plan.accent}
                className={`relative rounded-[var(--radius-card)] border bg-[var(--color-paper)] p-6 shadow-sm shadow-black/5 ${
                  plan.featured
                    ? "border-[var(--accent)] ring-1 ring-[var(--accent)]"
                    : "border-[var(--color-border)]"
                }`}
              >
                {plan.featured && (
                  <span className="tb-pill absolute -top-3 right-5 bg-[var(--accent)] px-3 py-1 text-xs font-bold text-[var(--accent-ink)]">
                    Most claimed
                  </span>
                )}
                <h3 className="text-lg font-semibold">{plan.name}</h3>
                <div className="mt-2 flex items-baseline gap-1">
                  <span className="text-4xl font-bold">{plan.price}</span>
                  <span className="text-sm text-[var(--color-slate-light)]">
                    flat
                  </span>
                </div>
                <p className="mt-3 text-sm text-[var(--color-slate-light)]">
                  {plan.blurb}
                </p>
                <ul className="mt-4 space-y-2">
                  {plan.points.map((point) => (
                    <li
                      key={point}
                      className="flex items-center gap-2 text-sm font-medium"
                    >
                      <span
                        aria-hidden
                        className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[10px] font-bold text-[var(--accent-ink)]"
                      >
                        ✓
                      </span>
                      {point}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── FAQ ────────────────────────────────────────────────── */}
      <section className="mx-auto w-full max-w-3xl px-5 py-14">
        <h2 className="text-2xl font-bold sm:text-3xl">Questions, answered</h2>
        <div className="mt-7 divide-y divide-[var(--color-border)] overflow-hidden rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-paper)]">
          {FAQS.map((faq) => (
            <details key={faq.q} className="group">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 font-semibold transition hover:text-[var(--accent-text)]">
                {faq.q}
                <span
                  aria-hidden
                  className="text-xl text-[var(--accent-text)] transition group-open:rotate-45"
                >
                  +
                </span>
              </summary>
              <p className="px-5 pb-5 text-sm text-[var(--color-slate-light)]">
                {faq.a}
              </p>
            </details>
          ))}
        </div>
      </section>

      {/* ── Closing CTA ────────────────────────────────────────── */}
      <section className="mx-auto w-full max-w-3xl px-5 pb-14">
        <div className="relative overflow-hidden rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-paper)] p-8 text-center shadow-sm shadow-black/5 sm:p-12">
          <div
            aria-hidden
            className="tb-glow pointer-events-none absolute inset-x-0 top-0 h-full"
          />
          <div className="relative">
            <h2 className="text-2xl font-bold sm:text-3xl">
              See your number in 60 seconds
            </h2>
            <p className="mx-auto mt-3 max-w-md text-[var(--color-slate-light)]">
              Free to check, no sign-up to see your estimate. You've nothing to
              lose but the tax you overpaid.
            </p>
            <a
              href="#trades"
              className="tb-btn mt-6 inline-block px-7 py-3.5 text-base"
            >
              Pick your trade →
            </a>
          </div>
        </div>
      </section>

      {/* ── Footer ─────────────────────────────────────────────── */}
      <footer className="border-t border-[var(--color-border)]">
        <div className="mx-auto w-full max-w-3xl px-5 py-8">
          <div className="flex items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element -- fixed-size static brand SVG; next/image adds no value and would need dangerouslyAllowSVG */}
            <img src="/brandmark.svg" alt="" className="h-6 w-6" />
            <span className="font-bold tracking-tight">Quibo</span>
          </div>
          <p className="mt-4 text-xs leading-relaxed text-[var(--color-slate-light)]/70">
            Figures shown are conservative estimates, not tax advice or a
            guarantee of a refund — your final figure is subject to HMRC review.
            Quibo is software that helps you prepare and file your own claim; we
            are not a tax agent and the refund is always paid to your own
            account. You can claim a CIS refund yourself for free at gov.uk.
          </p>
        </div>
      </footer>
    </main>
  );
}
