import { Check } from "lucide-react";
import type { Metadata } from "next";
import { CalculatorSection } from "@/components/pseo/CalculatorSection";
import { FaqSection } from "@/components/pseo/FaqSection";
import { FinalCta } from "@/components/pseo/FinalCta";
import { TrustStripFixed } from "@/components/pseo/TrustStripFixed";
import { WhatYouCanClaim } from "@/components/pseo/WhatYouCanClaim";
import { WorkedExample } from "@/components/pseo/WorkedExample";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { TYPICAL_REFUND_RANGE } from "@/components/site/TypicalRefundPill";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { CATCH_ALL_TRADE, getTradeById } from "@/config/trades";
import type { TradeExpense, TradeFaq } from "@/lib/content/types";
import { readEnv } from "@/lib/env";

// Rendered per request, never prerendered. The Navbar's account link renders
// behind CUSTOMER_DASHBOARD_ENABLED, a Worker var that does not exist during
// `next build` — prerendering this page would bake the flag as false and drop
// the only way into an account. See components/site/Navbar.tsx.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Quibo — claim back the CIS tax you overpaid",
  // Leads with the same claim as the h1 (from TYPICAL_REFUND_RANGE, so the two
  // cannot drift) and keeps the advance-not-a-bill correction: the old text
  // credited HMRC with the deduction and quoted the unregistered 30% rate.
  description: `Typical CIS refund ${TYPICAL_REFUND_RANGE}. Your contractor takes 20% off your pay before your tools, fuel and van are counted — an advance towards your tax, not your final bill. Check your free, conservative estimate in seconds.`,
};

/**
 * The claimable-cost cards, verbatim from Rich's 4 Sep 2026 mockup.
 *
 * Held here as literals rather than read through lib/content/store.ts on purpose.
 * The pSEO trade pages source these from Supabase and 404 when a trade is
 * unpublished; wiring the homepage to the same store would put the front door
 * behind a content row and a network call it has never needed. Typed as
 * TradeExpense so the shared WhatYouCanClaim renders them unchanged.
 *
 * The descriptions keep the mockup's plumber flavour (boiler parts, Gas Safe) —
 * Gabriel's call on 7 Sep, alongside keeping the worked example plumber-framed:
 * plumbers are the campaign's lead trade, and matching Rich's words was the
 * point of the exercise.
 */
const CLAIMS: TradeExpense[] = [
  {
    label: "Van, fuel & mileage",
    description:
      "Running a van between jobs, or mileage if you use your own vehicle for work.",
  },
  {
    label: "Tools & equipment",
    description: "Wrenches, pipe cutters, pressure testers and power tools.",
  },
  {
    label: "Materials you fronted",
    description:
      "Pipe, fittings, boiler parts and fixtures you paid for before being reimbursed.",
  },
  {
    label: "Workwear & PPE",
    description:
      "Boots, gloves, knee pads and overalls — and the cost of washing them.",
  },
  {
    label: "Certification & training",
    description: "Gas Safe registration, water-regs and CPD courses.",
  },
  {
    label: "Phone, internet & admin",
    description:
      "The work share of your phone and broadband, plus accounting software.",
  },
  {
    label: "Use of home as office",
    description:
      "A reasonable allowance for quoting, invoicing and paperwork done from home.",
  },
];

/**
 * The journey, as the four steps Rich drew — retitled from "Check your number /
 * Sign up free / Upload your statements / Sign, submit, get paid" to his wording,
 * and re-scoped to the funnel he specified (estimate → account → CIS statements →
 * bank statements → questions → pay → return).
 *
 * Deliberately NOT components/pseo/HowItWorks.tsx, whose copy differs and which
 * renders on every pSEO trade and town page — i.e. exactly where the ads land.
 * Rich's instruction was about this page, so changing the shared component would
 * silently rewrite live ad landing pages nobody reviewed for it.
 */
const STEPS = [
  {
    title: "Check your refund estimate",
    body: "Tell us what you usually get paid a month and see what you could be owed — free, in less than 10 seconds, no sign-up to see your estimate.",
  },
  {
    title: "Sign up for free",
    body: "Like your number? Leave your details and we'll set you up. No card, no commitment, and you only pay if we prepare your return.",
  },
  {
    title: "Upload your documents",
    // NO "coming soon" hedge, and that is a correction rather than an over-claim.
    // The homepage carried one because AI_PARSE_ENABLED and
    // EXPENSE_CATEGORISE_ENABLED shipped off; both have been SET in staging and
    // production since 12 Aug 2026, so the AI review is live. The hedge that is
    // still true covers the one-tap UK Open Banking connection (BANK_FEED_ENABLED
    // is false and stays false until the provider confirms in writing) — and this
    // copy no longer mentions it, so there is nothing left to qualify. Re-add a
    // caveat here only if this step starts promising a bank connection again.
    body: "Send us your CIS & bank statements and our AI will read every transaction to find the expenses you can claim.",
  },
  {
    title: "Refund to your account",
    body: "You file your own claim and HMRC pays the refund straight into your account. We charge a fixed fee when we hand you the finished return.",
  },
];

// The two FEE BANDS from config/billing.ts — £49 below a £999 claim, £99 at or
// above it (bandedFeePence / FEE_BAND_BOUNDARY_PENCE). Rich set these on
// 12 Aug 2026, replacing the earlier £99/£299 "last 2 years / full 4 years"
// tiers, which priced by year count and contradicted the banded fee the code
// actually charges. There is no £299 charge path in the codebase — see the
// header of config/billing.ts ("NOT the £299 older-years charge — those are
// later, separate builds").
//
// Keep these in step with config/billing.ts by hand: this is marketing copy, so
// it is deliberately NOT imported from there — a price shown to a visitor and a
// price charged to a card have different review requirements, and importing
// would make a config change silently rewrite published prices.
//
// BOTH bands are shown here, unlike the results page Rich asked to show only the
// qualifying one ("only show the one that they would qualify for"). Not a
// contradiction: that page knows the claim size and this one does not, which is
// the same reasoning as components/upload/NextStepsPanel.tsx.
const PLANS = [
  {
    name: "Smaller claims",
    price: "£49",
    blurb:
      "Where the claim we prepare comes to under £999. The fee is the same however many years it covers.",
    points: ["Fixed fee, never a percentage", "Charged when we hand it over"],
    featured: false,
  },
  {
    name: "£999 and over",
    price: "£99",
    blurb:
      "Where the claim we prepare comes to £999 or more — which is most CIS claims. £99 is the most we ever charge, however large your refund.",
    points: ["Fixed fee, never a percentage", "Full refund until you download"],
    featured: true,
  },
];

/**
 * The five questions on Rich's mockup, in his order.
 *
 * He added "Do I usually get a refund?" in second place. The mockup's blank
 * accordion row sits exactly where "Is my bank data safe?" used to be, so that
 * question was most likely emptied by the editor the mockup was drawn in rather
 * than dropped on purpose — Gabriel's call on 7 Sep was to ship the five visible
 * ones and raise the blank with Rich instead of guessing. Restoring the
 * data-safety entry is a one-line change if he wants it back.
 */
const FAQS: TradeFaq[] = [
  {
    question: "Am I actually owed anything?",
    // 20%, not "20–30%": the sentence is conditioned on being CIS-REGISTERED, and
    // 30% is the rate applied when a subcontractor is not registered or cannot be
    // verified. Quoting the range inside that condition contradicted itself.
    answer:
      "If you're CIS-registered and self-employed, 20% was deducted from your pay before any of your expenses or your tax-free allowance were counted. That's exactly why most subcontractors overpay. The only way to know your number is to check — it's free.",
  },
  {
    question: "Do I usually get a refund?",
    // NEW on Rich's mockup, so the answer is ours. It explains the MECHANISM and
    // names who is not owed anything, rather than quoting a success rate: we have
    // paid no refunds yet, so any "9 in 10" figure here would be invented.
    answer:
      "Most CIS subcontractors do, because of how the deduction works: 20% comes off your pay before a single tool, mile or tank of diesel is counted, and before your tax-free allowance. Not everyone is owed something — if you were paid a lot and had very few costs, or you've already had the tax back for that year, there may be nothing to claim. The estimate tells you either way, free.",
  },
  {
    question: "What does it cost?",
    answer:
      "A fixed fee based on the size of the claim we prepare — £49 under £999, £99 at £999 or more. Never a percentage of your refund. We charge when we hand you the finished return to submit, and you can cancel for a full refund any time before you download it. Checking your estimate is free.",
  },
  {
    question: "Does the money come to me?",
    answer:
      "Always. The refund is paid straight into your own bank account by HMRC — we never take a cut from it or have it paid to us. You file the claim yourself; we're the software that prepares it.",
  },
  {
    question: "Could I just do this myself?",
    answer:
      "You can — you can claim a CIS refund for free directly at gov.uk. Quibo does the digging, the maths and the paperwork for you, and keeps a full backup pack in case HMRC ever asks questions.",
  },
];

/**
 * The worked example stays on the PLUMBER profile while the calculator above it
 * runs on the catch-all trade. Deliberate, and Gabriel's explicit call on 7 Sep:
 * the example is an illustration rather than anyone's estimate (it says so), the
 * mockup's prose names a plumber, and both trades carry the same 0.25 average
 * expense rate — so nothing about the arithmetic depends on which one is passed.
 */
const EXAMPLE_TRADE = getTradeById("plumber") ?? CATCH_ALL_TRADE;

export default function Home() {
  // Server-side only, exactly as app/[slug]/page.tsx reads them — never from
  // client env. Threaded into the calculator so the funnel behaves identically
  // whether a subbie starts here or on a trade page.
  const paperPostEnabled = readEnv("PAPER_POST_FLOW_ENABLED") === "true";

  return (
    <main className="relative min-h-dvh overflow-hidden">
      {/* Signature glow — anchored to the very top of the page so it sits
          behind the navbar too, not just the hero below it. */}
      <div
        aria-hidden
        className="tb-glow pointer-events-none absolute inset-x-0 top-0 h-[540px]"
      />

      {/* ── Header ──────────────────────────────────────────────── */}
      <Navbar />

      {/* ── Hero ────────────────────────────────────────────────── */}
      {/* No trade picker and no location: "There is no need for trade selection
          or location, that was ai seo or seo, we can have them on other pages"
          (Rich, 4 Sep 2026). The trade pages keep both, and the footer still
          links every trade calculator. There is no hero CTA either — the
          estimate widget itself is the next thing on the page. */}
      <section className="relative">
        <div className="relative mx-auto w-full max-w-3xl px-5 pt-10 pb-4 text-center sm:pt-16">
          <Badge
            variant="outline"
            className="border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold uppercase tracking-widest"
          >
            CIS Refund
          </Badge>

          {/* The figure comes from TYPICAL_REFUND_RANGE, never a literal: that
              component exists so this published money claim changes in exactly
              one place and cannot drift between here and the pSEO pages the ads
              point at. Rich typed it "£2000-£3000"; the constant carries our
              house formatting (thousands separator, en dash). */}
          <h1 className="mx-auto mt-6 max-w-2xl text-4xl font-bold sm:text-6xl">
            Typical CIS Refund {TYPICAL_REFUND_RANGE}
          </h1>

          {/* The old h1 carried this correction and Rich's headline replaces it,
              so it moves here rather than leaving the page. Says WHOSE 20% it is
              and that it is an advance rather than a bill: the contractor deducts
              the money and passes it to HMRC, and 30% is the rate for
              subcontractors who are NOT CIS-registered — not the audience the ads
              buy. Two commenters on the July creative read a bare "20%" as an
              income tax rate and argued about it under the ad. "Advance payments
              towards ... tax and National Insurance" is gov.uk's own description
              of a CIS deduction, so this adds no new tax claim. */}
          <p className="text-muted-foreground mx-auto mt-5 max-w-xl text-lg">
            That 20% off your invoices is an advance towards your tax, not your
            final bill — and most CIS subcontractors overpay.
          </p>

          <p className="text-muted-foreground border-border bg-card/60 mx-auto mt-6 inline-block rounded-3xl border px-5 py-3 text-sm">
            Find out how much you can reclaim below — takes under 10 seconds
          </p>
        </div>
      </section>

      {/* ── Estimate ────────────────────────────────────────────── */}
      {/* Mounted on the CATCH-ALL trade because this page asks for no trade. Its
          average expense rate is 0.25, identical to plumber's, so removing the
          picker changed no figure and needed no new sign-off.

          Mounting the calculator here also retires the `?ref=` forwarding this
          page used to do: it threaded `ref` onto the trade-card links because the
          Calculator reads `ref` from the URL of the page it is mounted on, and it
          was only ever mounted on the trade pages. It now reads this page's own
          URL, so a paid click landing here keeps its attribution with no help. */}
      <CalculatorSection
        trade={CATCH_ALL_TRADE}
        paperPostEnabled={paperPostEnabled}
        accountsEnabled={CUSTOMER_DASHBOARD_ENABLED}
      />

      {/* ── Trust strip ────────────────────────────────────────── */}
      {/* After the calculator, not before it. Campaign 2 put ~1,000 views on the
          trade pages with a trust card between the headline and the widget and
          got almost no completions — enough to push the calculator under the fold
          on a phone, which is most of this traffic. Same ordering here. */}
      <TrustStripFixed />

      {/* ── What you can claim ─────────────────────────────────── */}
      <WhatYouCanClaim
        heading="What you can claim"
        tradeName={CATCH_ALL_TRADE.name}
        expenses={CLAIMS}
      />

      {/* ── A worked example ───────────────────────────────────── */}
      <WorkedExample trade={EXAMPLE_TRADE} />

      {/* ── How it works ───────────────────────────────────────── */}
      <section
        id="how-it-works"
        className="border-border bg-card/40 scroll-mt-6 border-t"
      >
        <div className="mx-auto w-full max-w-3xl px-5 py-14">
          <h2 className="text-2xl font-bold sm:text-3xl">How it works</h2>
          <p className="text-muted-foreground mt-2">
            You stay in control the whole way — we do the digging and the
            paperwork, you file your own claim.
          </p>

          <ol className="mt-8 grid gap-4 sm:grid-cols-2">
            {STEPS.map((step, i) => (
              <li
                key={step.title}
                className="border-border bg-card rounded-3xl border p-6 shadow-sm shadow-black/5"
              >
                <span className="tb-mark flex h-9 w-9 items-center justify-center rounded-full text-sm font-bold">
                  {i + 1}
                </span>
                <h3 className="mt-4 text-lg font-semibold">{step.title}</h3>
                <p className="text-muted-foreground mt-2 text-sm">
                  {step.body}
                </p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* ── Pricing ────────────────────────────────────────────── */}
      {/* KEPT, though Rich's mockup has no pricing section. His own footer still
          links /#pricing from every page, this is the only place outside /terms
          that publishes the bands, and the trust strip above promises a fixed
          fee — so deleting it would dangle a link and hide the price. His pricing
          instruction was about the results page, not this one. Easy to drop if
          he confirms he wants it gone. */}
      <section
        id="pricing"
        className="border-border bg-card/40 scroll-mt-6 border-t"
      >
        <div className="mx-auto w-full max-w-3xl px-5 py-14">
          <h2 className="text-2xl font-bold sm:text-3xl">
            One fixed fee. Never a cut of your refund.
          </h2>
          <p className="text-muted-foreground mt-2 max-w-xl">
            We charge when we hand you the finished return to submit — and you
            can cancel for a full refund any time before you download it.
            Checking your estimate is always free.
          </p>

          <div className="mt-8 grid gap-4 sm:grid-cols-2">
            {PLANS.map((plan) => (
              // The badge is a SIBLING of the card, not a child, and the positioning
              // context is this wrapper. The Card primitive is `overflow-hidden` — it
              // needs to be, to clip a first/last child image to its rounded corners —
              // so a badge inside it sitting at `-top-3` was cut off at the card's edge
              // instead of overflowing it. Hoisting the badge out keeps every bit of the
              // card's own clipping intact. `h-full` on the Card because the wrapper is
              // now the grid item, and the card would otherwise stop at its content
              // height rather than matching its neighbour.
              <div key={plan.name} className="relative h-full">
                {plan.featured && (
                  <Badge className="absolute -top-3 right-5 z-10 px-3 py-1 text-xs font-bold">
                    Most claimed
                  </Badge>
                )}
                <Card
                  className={`h-full rounded-3xl shadow-sm shadow-black/5 ${
                    plan.featured ? "border-primary ring-primary ring-1" : ""
                  }`}
                >
                  <CardHeader className="gap-2">
                    <CardTitle className="text-lg">{plan.name}</CardTitle>
                    <div className="flex items-baseline gap-1">
                      <span className="text-4xl font-bold">{plan.price}</span>
                      <span className="text-muted-foreground text-sm">
                        flat
                      </span>
                    </div>
                    <CardDescription>{plan.blurb}</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ul className="space-y-2">
                      {plan.points.map((point) => (
                        <li
                          key={point}
                          className="flex items-center gap-2 text-sm font-medium"
                        >
                          {/* strokeWidth 4 so the tick still reads as solid — see TrustStrip. */}
                          <span
                            aria-hidden
                            className="bg-primary text-primary-foreground flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
                          >
                            <Check className="size-3" strokeWidth={4} />
                          </span>
                          {point}
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── FAQ ────────────────────────────────────────────────── */}
      {/* Wrapped so the footer's /#faq link still has an anchor to land on —
          FaqSection renders its own <section> but carries no id. */}
      <div id="faq" className="scroll-mt-6">
        <FaqSection faqs={FAQS} />
      </div>

      {/* ── Closing CTA ────────────────────────────────────────── */}
      {/* The shared component is already word-for-word what the mockup shows,
          down to the button label, so there is nothing to fork here. */}
      <FinalCta />

      {/* ── Footer ─────────────────────────────────────────────── */}
      <Footer />
    </main>
  );
}
