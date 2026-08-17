import type { Metadata } from "next";
import Link from "next/link";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

// Rendered per request, never prerendered. The Navbar's account link renders
// behind CUSTOMER_DASHBOARD_ENABLED, a Worker var that does not exist during
// `next build` — prerendering this page would bake the flag as false and drop
// the only way into an account. See components/site/Navbar.tsx.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "About Quibo — software that helps you claim your CIS refund",
  description:
    "Quibo is software that helps UK construction subcontractors prepare and file their own CIS tax refund. AI does the digging and paperwork; you stay in control and the refund goes to your own account.",
};

// Plain-English walkthrough of what the AI actually does — mirrors the
// homepage "How it works" voice, kept to what the software does (read,
// categorise, draft) rather than any tax outcome.
const AI_STEPS = [
  {
    title: "Reads every transaction",
    body: "Upload your statements and the AI works through each line — no scrolling through a year of payments yourself. A one-tap bank connection through UK Open Banking is on the way.",
  },
  {
    title: "Sorts the work costs from the rest",
    body: "It groups the spend that looks like the cost of being on the tools — van, fuel, tools, PPE, phone — and sets aside everything that clearly isn't.",
  },
  {
    title: "Only asks when it's unsure",
    body: "Where a transaction could go either way, it asks you one plain question — “was that £60 at the pump for work?” — instead of guessing.",
  },
  {
    title: "Drafts the paperwork",
    body: "It pulls the figures together into a claim you can review, with a backup pack kept on file in case HMRC ever asks questions.",
  },
];

export default function About() {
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
            About Quibo
          </Badge>

          <h1 className="mx-auto mt-6 max-w-2xl text-4xl font-bold sm:text-6xl">
            Why Quibo exists
          </h1>

          <p className="text-muted-foreground mx-auto mt-5 max-w-xl text-lg sm:text-xl">
            Quibo is software that helps UK construction subcontractors prepare
            and file their own CIS tax refund. You stay in control the whole
            way: you file the claim, and the refund is paid straight into your
            own account.
          </p>

          <p className="text-muted-foreground mx-auto mt-5 max-w-xl text-base">
            We&apos;re not a tax agent and we&apos;re not here to replace your
            accountant. We&apos;re the tool that does the slow, fiddly part —
            the digging, the sorting and the paperwork — so checking what
            you&apos;re owed takes minutes instead of an evening.
          </p>
        </div>
      </section>

      {/* ── Built by people who know CIS ────────────────────────── */}
      <section className="mx-auto w-full max-w-3xl px-5 py-14">
        <h2 className="text-2xl font-bold sm:text-3xl">
          Built by people who know CIS
        </h2>
        <p className="text-muted-foreground mt-3 max-w-xl">
          The Construction Industry Scheme takes 20–30% off your pay at source,
          before a single tool, mile or tank of diesel is counted.
          {/* TODO(aaron): confirm regulated claim — "most subcontractors overpay" is on the homepage; keep wording aligned with sign-off */}{" "}
          That&apos;s exactly why so many subcontractors end up overpaying.
        </p>
        <p className="text-muted-foreground mt-4 max-w-xl">
          We built Quibo around how that scheme actually works on the ground —
          for sole traders on the tools, not finance teams. The questions are in
          plain English, the examples are tailored to your trade, and nothing
          assumes you&apos;ve kept a perfect shoebox of receipts.
        </p>
      </section>

      {/* ── How the AI does the heavy lifting ───────────────────── */}
      <section className="border-border bg-card/40 border-t">
        <div className="mx-auto w-full max-w-3xl px-5 py-14">
          <h2 className="text-2xl font-bold sm:text-3xl">
            How the AI does the heavy lifting
          </h2>
          <p className="text-muted-foreground mt-2 max-w-xl">
            The AI does the digging and the maths; you stay the one who decides
            and files. Here&apos;s what it&apos;s doing behind the scenes.
          </p>

          <ol className="mt-8 grid gap-4 sm:grid-cols-2">
            {AI_STEPS.map((step, i) => (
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

      {/* ── Conservative by design ──────────────────────────────── */}
      <section className="mx-auto w-full max-w-3xl px-5 py-14">
        <h2 className="text-2xl font-bold sm:text-3xl">
          Conservative by design
        </h2>
        <p className="text-muted-foreground mt-3 max-w-xl">
          Over-claiming isn&apos;t a shortcut — it&apos;s a problem waiting to
          land back on you. So Quibo is built to be cautious on purpose.
        </p>

        <div className="mt-7 grid gap-4 sm:grid-cols-2">
          <Card className="rounded-3xl shadow-sm shadow-black/5">
            <CardHeader className="gap-2">
              <CardTitle className="text-lg">Estimates, not promises</CardTitle>
              <CardDescription>
                {/* TODO(aaron): confirm regulated claim — refund-estimate framing and "subject to HMRC review" wording */}
                Every figure is shown as a conservative estimate, not a
                guarantee. Your final refund is subject to HMRC review — we
                never put a number on it we can&apos;t stand behind.
              </CardDescription>
            </CardHeader>
          </Card>

          <Card className="rounded-3xl shadow-sm shadow-black/5">
            <CardHeader className="gap-2">
              <CardTitle className="text-lg">
                Double-checked, not inflated
              </CardTitle>
              <CardDescription>
                {/* TODO(aaron): confirm regulated claim — "only what you can reasonably claim" edges toward a tax-correctness assertion */}
                Where something is borderline, we ask rather than assume, and
                the claim only includes what you can reasonably stand behind if
                asked.
              </CardDescription>
            </CardHeader>
          </Card>
        </div>

        <p className="text-muted-foreground mt-6 max-w-xl text-sm">
          It&apos;s a fixed fee — typically cheaper than a traditional
          accountant — charged when we hand you the finished return, and
          refundable in full until you download it. What it isn&apos;t is a
          replacement for regulated tax advice. If your affairs are complex, an
          accountant is still the right call.
        </p>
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
              Free to check, no sign-up to see your estimate. Pick your trade
              and see what you could be owed.
            </p>
            <Button
              className="mt-6 h-auto rounded-full px-7 py-3.5 text-base font-bold"
              render={<Link href="/#trades" />}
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
