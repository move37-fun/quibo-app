import { Check } from "lucide-react";
import type { Metadata } from "next";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { TrustStrip } from "@/components/TrustStrip";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { TRADES } from "@/config/trades";
import { refQuery } from "@/lib/analytics/ref-param";

// Rendered per request, never prerendered. The Navbar's account link renders
// behind CUSTOMER_DASHBOARD_ENABLED, a Worker var that does not exist during
// `next build` — prerendering this page would bake the flag as false and drop
// the only way into an account. See components/site/Navbar.tsx.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Quibo — claim back the CIS tax you overpaid",
  // Mirrors the hero subhead's correction — see the comment above it. The old
  // text credited HMRC with the deduction and quoted the unregistered 30% rate.
  description:
    "Your contractor takes 20% off your pay before your tools, fuel and van are counted — an advance towards your tax, not your final bill. Most CIS subcontractors overpay. Check your free, conservative refund estimate in 60 seconds.",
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
    title: "Upload your statements",
    // Both claims are "coming soon" because both FLAGS ship off in production, not
    // because the code is missing: AI_PARSE_ENABLED gates the statement transport and
    // EXPENSE_CATEGORISE_ENABLED gates categorisation (lib/expense-categorise/ is now
    // wired through app/api/admin/bank-statements/[batchId]/categorise). Re-split this
    // copy only alongside the PR that turns those flags on in production.
    body: "Send us your bank statements and our AI will read every transaction to find the expenses you can claim. Both the AI review and a one-tap bank connection via UK Open Banking are coming soon.",
  },
  {
    title: "Answer a few quick questions",
    body: "We only ask about the transactions we're unsure of — “was that £60 at the pump for work?” — then double-check nothing is over-claimed.",
  },
  {
    title: "Sign, submit, get paid",
    body: "You file your own claim and the refund lands in your account, usually within 3–6 weeks. We charge when we hand you the finished return, not a cut of your refund.",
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

const FAQS = [
  {
    q: "Am I actually owed anything?",
    // 20%, not "20–30%": the sentence is conditioned on being CIS-REGISTERED, and
    // 30% is the rate applied when a subcontractor is not registered or cannot be
    // verified. Quoting the range inside that condition contradicted itself.
    a: "If you're CIS-registered and self-employed, 20% was deducted from your pay before any of your expenses or your tax-free allowance were counted. That's exactly why most subcontractors overpay. The only way to know your number is to check — it's free.",
  },
  {
    q: "What does it cost?",
    a: "A fixed fee based on the size of the claim we prepare — £49 under £999, £99 at £999 or more. Never a percentage of your refund. We charge when we hand you the finished return to submit, and you can cancel for a full refund any time before you download it. Checking your estimate is free.",
  },
  {
    q: "Does the money come to me?",
    a: "Always. The refund is paid straight into your own bank account by HMRC — we never take a cut from it or have it paid to us. You file the claim yourself; we're the software that prepares it.",
  },
  {
    q: "Is my bank data safe?",
    a: "Yes. Today you send us your statements: we keep them in private, encrypted storage, we only keep what preparing your claim needs, and we're ICO-registered. When our one-tap bank connection launches it will run on FCA-regulated UK Open Banking — the same secure rails your banking app uses — and you'll stay in control of the connection.",
  },
  {
    q: "Could I just do this myself?",
    a: "You can — you can claim a CIS refund for free directly at gov.uk. Quibo does the digging, the maths and the paperwork for you, and keeps a full backup pack in case HMRC ever asks questions.",
  },
];

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  // Forward `?ref=` from the ad URL onto the trade-card links. The Calculator
  // reads `ref` from the URL of the page it is mounted on, and it is mounted on
  // the TRADE pages — so without this, a paid click that lands here and picks a
  // trade arrives at the calculator with no ref, and the lead it produces is
  // indistinguishable from organic. Nothing errored; the attribution just went
  // missing, which is the worst shape for a measurement bug.
  //
  // Safe to read searchParams here because this page is already force-dynamic
  // (see the note above `dynamic`) — it never prerenders, so there is no
  // static-render conflict to introduce.
  const tradeQuery = refQuery((await searchParams).ref);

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
      <section className="relative">
        <div className="relative mx-auto w-full max-w-3xl px-5 pt-10 pb-4 text-center sm:pt-16">
          <Badge
            variant="outline"
            className="border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold uppercase tracking-widest"
          >
            CIS tax refunds for UK trades
          </Badge>

          <h1 className="mx-auto mt-6 max-w-2xl text-4xl font-bold sm:text-6xl">
            How much CIS tax are you owed back?
          </h1>

          {/* Says WHOSE 20% it is, and that it is an advance rather than a bill.
              The previous line ("HMRC takes 20–30%") got both halves wrong: the
              contractor deducts the money and passes it to HMRC, and 30% is the
              rate for subcontractors who are NOT CIS-registered — not the
              audience the ads buy. Two commenters on the July creative read a
              bare "20%" as an income tax rate and argued about it under the ad,
              which is the confusion this wording exists to remove. "Advance
              payments towards ... tax and National Insurance" is gov.uk's own
              description of a CIS deduction, so this adds no new tax claim. */}
          <p className="text-muted-foreground mx-auto mt-5 max-w-xl text-lg sm:text-xl">
            Your contractor takes 20% off your pay before you&apos;ve counted a
            single tool, mile or tank of diesel. That&apos;s an advance towards
            your tax, not your final bill — and most subcontractors overpay.
            Check what you&apos;re owed in 60 seconds.
          </p>

          {/* The one hard number the brief says to lead with everywhere. */}
          <div className="border-border bg-card mx-auto mt-8 inline-flex items-baseline gap-2 rounded-3xl border px-5 py-3 shadow-sm shadow-black/5">
            <span className="text-muted-foreground text-sm">
              Typical refund
            </span>
            <span className="bg-[image:var(--brand-gradient)] bg-clip-text text-2xl font-bold text-transparent sm:text-3xl">
              £2,000–£3,000
            </span>
          </div>

          <div className="mt-8 flex flex-col items-center gap-5">
            <Button
              className="h-auto w-full max-w-xs rounded-full px-6 py-3.5 text-base font-bold sm:w-auto"
              render={<a href="#trades" />}
            >
              Pick your trade →
            </Button>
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
        <h2 className="text-2xl font-bold sm:text-3xl">
          Start with your trade
        </h2>
        <p className="text-muted-foreground mt-2">
          Same conservative engine, examples tailored to your line of work.
        </p>

        <div className="mt-7 grid gap-3 sm:grid-cols-2">
          {TRADES.map((t) => (
            <Card
              key={t.id}
              className="group relative flex-row items-center justify-between gap-0 rounded-3xl p-5 shadow-sm shadow-black/5 transition hover:shadow-md hover:ring-primary"
            >
              {/* Stretched link — base-nova Card is a plain div (no asChild). The
                  anchor carries the visible label (accessible name) and covers the
                  whole card via a ::before pseudo-element. */}
              <a
                href={`/${t.slug}${tradeQuery}`}
                className="text-xl font-semibold capitalize before:absolute before:inset-0 before:content-['']"
              >
                {t.plural}
              </a>
              <span className="text-primary transition group-hover:translate-x-1">
                →
              </span>
            </Card>
          ))}
        </div>
      </section>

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

      {/* ── What counts as an expense ──────────────────────────── */}
      <section className="mx-auto w-full max-w-3xl px-5 py-14">
        <h2 className="text-2xl font-bold sm:text-3xl">
          What counts as an expense
        </h2>
        <p className="text-muted-foreground mt-2 max-w-xl">
          The everyday costs of being on the tools come off your taxable profit.
          Most lads never claim half of them — that&apos;s where your refund
          hides.
        </p>

        <ul className="mt-7 flex flex-wrap gap-2.5">
          {CLAIMABLE.map((item) => (
            <Badge
              key={item}
              variant="outline"
              className="bg-card gap-2 px-4 py-2 text-sm font-medium"
              render={<li />}
            >
              {/* strokeWidth 4 so the tick still reads as solid — see TrustStrip. This
                  pill is 16px, a step smaller than the 20px ones elsewhere. */}
              <span
                aria-hidden
                className="bg-primary text-primary-foreground flex h-4 w-4 items-center justify-center rounded-full"
              >
                <Check className="size-2.5" strokeWidth={4} />
              </span>
              {item}
            </Badge>
          ))}
        </ul>
      </section>

      {/* ── Pricing ────────────────────────────────────────────── */}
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
      <section
        id="faq"
        className="mx-auto w-full max-w-3xl scroll-mt-6 px-5 py-14"
      >
        <h2 className="text-2xl font-bold sm:text-3xl">Questions, answered</h2>
        <Accordion multiple={false} className="mt-7 space-y-3">
          {FAQS.map((faq, i) => (
            <AccordionItem
              key={faq.q}
              value={`faq-${i}`}
              className="bg-card rounded-2xl border px-5 last:border-b"
            >
              <AccordionTrigger className="text-left text-base font-semibold hover:no-underline">
                {faq.q}
              </AccordionTrigger>
              <AccordionContent className="text-muted-foreground text-sm">
                {faq.a}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </section>

      {/* ── Closing CTA ────────────────────────────────────────── */}
      <section className="mx-auto w-full max-w-3xl px-5 pb-14">
        <div className="border-border bg-card relative overflow-hidden rounded-3xl border p-8 text-center shadow-sm shadow-black/5 sm:p-12">
          <div
            aria-hidden
            className="tb-glow pointer-events-none absolute inset-x-0 top-0 h-full"
          />
          <div className="relative">
            <h2 className="text-2xl font-bold sm:text-3xl">
              See your number in 60 seconds
            </h2>
            <p className="text-muted-foreground mx-auto mt-3 max-w-md">
              Free to check, no sign-up to see your estimate. You&apos;ve
              nothing to lose but the tax you overpaid.
            </p>
            <Button
              className="mt-6 h-auto rounded-full px-7 py-3.5 text-base font-bold"
              render={<a href="#trades" />}
            >
              Pick your trade →
            </Button>
          </div>
        </div>
      </section>

      {/* ── Footer ─────────────────────────────────────────────── */}
      <Footer />
    </main>
  );
}
