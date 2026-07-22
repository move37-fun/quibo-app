/**
 * Terms of Service — static, prose-only page mirroring app/about/page.tsx.
 *
 * ⚠️ TEMPLATE COPY, NOT LEGAL ADVICE. This wording expands the commitments
 * already made in the footer disclaimer (components/site/Footer.tsx) into
 * plain-English sections, but it MUST be reviewed by a solicitor before
 * launch — the /terms + /privacy legal review is tracked as a separate task.
 */

import type { Metadata } from "next";
import Link from "next/link";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";

export const metadata: Metadata = {
  title: "Terms & Conditions — Quibo",
  description:
    "The terms for using Quibo: software that helps UK construction subcontractors prepare and file their own CIS tax refund. Flat fee, no-win-no-fee, refund paid to your own account.",
};

// Stamped once, at build time, from the date the page is rendered into the
// bundle — so it reflects when these terms were last published, not when a
// visitor happens to view them. Formatted as a UK date, e.g. "30 June 2026".
const LAST_UPDATED = new Date().toLocaleDateString("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
});

export default function Terms() {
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
        <div className="relative mx-auto w-full max-w-3xl px-5 pt-10 pb-4 sm:pt-16">
          <h1 className="text-4xl font-bold sm:text-6xl">
            Terms &amp; Conditions
          </h1>

          <p className="text-muted-foreground mt-3 text-sm">
            Last updated: {LAST_UPDATED}
          </p>

          <p className="text-muted-foreground mt-5 max-w-xl text-lg">
            These terms explain how Quibo works and what you can expect from us.
            We&apos;ve written them in plain English. Quibo is software that
            helps you prepare and file your own CIS tax refund — you stay in
            control the whole way, and the refund is paid straight into your own
            account.
          </p>
        </div>
      </section>

      {/* ── 1. Who we are ───────────────────────────────────────── */}
      <section className="mx-auto w-full max-w-3xl px-5 py-14">
        <h2 className="text-2xl font-bold sm:text-3xl">Who we are</h2>
        <p className="text-muted-foreground mt-3 max-w-xl">
          Quibo is a product of Allen Living Limited, a company registered in
          England &amp; Wales (Companies House number 14787139). In these terms,
          &quot;Quibo&quot;, &quot;we&quot;, &quot;us&quot; and &quot;our&quot;
          mean Allen Living Limited.
        </p>
        <p className="text-muted-foreground mt-4 max-w-xl">
          Quibo is <strong>software, not a tax agent</strong>. We help you do
          the slow, fiddly part — the digging, the sorting and the paperwork —
          but you file your own claim with HMRC and you remain responsible for
          it. We are not your accountant and we don&apos;t replace regulated tax
          advice.
        </p>
      </section>

      {/* ── 2. Our fee ──────────────────────────────────────────── */}
      <section className="border-border bg-card/40 border-t">
        <div className="mx-auto w-full max-w-3xl px-5 py-14">
          <h2 className="text-2xl font-bold sm:text-3xl">
            A flat fee, never a percentage
          </h2>
          <p className="text-muted-foreground mt-3 max-w-xl">
            We charge a single, fixed fee for using Quibo — the flat fee shown
            at sign-up. It is the same amount whatever the size of your refund:
            we <strong>never</strong> take a percentage or a cut of what you get
            back. The fee that applies to you is the one stated up front, before
            you commit, with no hidden extras.
          </p>
        </div>
      </section>

      {/* ── 3. No-win, no-fee ───────────────────────────────────── */}
      <section className="mx-auto w-full max-w-3xl px-5 py-14">
        <h2 className="text-2xl font-bold sm:text-3xl">No win, no fee</h2>
        <p className="text-muted-foreground mt-3 max-w-xl">
          You are only charged the flat fee once HMRC has confirmed a refund and
          that refund is greater than the fee. If your claim doesn&apos;t result
          in a refund, or the refund doesn&apos;t exceed the fee, you pay
          nothing.
        </p>
        <p className="text-muted-foreground mt-4 max-w-xl">
          Your refund is always paid directly to your own bank account by HMRC.
          Quibo never receives your refund and never nominates itself to be paid
          on your behalf — the money goes to you.
        </p>
      </section>

      {/* ── 4. Estimates, not guarantees ────────────────────────── */}
      <section className="border-border bg-card/40 border-t">
        <div className="mx-auto w-full max-w-3xl px-5 py-14">
          <h2 className="text-2xl font-bold sm:text-3xl">
            Estimates, not guarantees
          </h2>
          <p className="text-muted-foreground mt-3 max-w-xl">
            Every figure shown in our calculator and inside the app is a{" "}
            <strong>conservative estimate</strong>, not a guarantee. Your final
            refund is determined by HMRC and is subject to their review — we
            can&apos;t promise a specific amount, or that you&apos;ll receive a
            refund at all.
          </p>
          <p className="text-muted-foreground mt-4 max-w-xl">
            You don&apos;t have to use Quibo: you can claim a CIS refund
            yourself, directly with HMRC, for free at{" "}
            <a
              href="https://www.gov.uk/what-you-must-do-as-a-cis-subcontractor"
              className="underline underline-offset-4"
              rel="nofollow noopener"
              target="_blank"
            >
              gov.uk
            </a>
            . Our fee is for the software and the work it saves you, not for
            access to your refund.
          </p>
        </div>
      </section>

      {/* ── 5. Your right to cancel ─────────────────────────────── */}
      <section className="mx-auto w-full max-w-3xl px-5 py-14">
        <h2 className="text-2xl font-bold sm:text-3xl">
          Your right to cancel (14 days)
        </h2>
        <p className="text-muted-foreground mt-3 max-w-xl">
          You have a statutory right to cancel within 14 days of signing up,
          without giving a reason. If you cancel within this period and no fee
          has yet become due, you owe us nothing.
        </p>
      </section>

      {/* ── 6. Stored-card mandate ──────────────────────────────── */}
      <section className="border-border bg-card/40 border-t">
        <div className="mx-auto w-full max-w-3xl px-5 py-14">
          <h2 className="text-2xl font-bold sm:text-3xl">Saving your card</h2>
          <p className="text-muted-foreground mt-3 max-w-xl">
            When you save a payment card with us, you pre-authorise us to charge
            the flat fee to that card off-session (without you needing to be
            present). We will only ever make that charge{" "}
            <strong>
              once your refund has been confirmed by HMRC and exceeds the fee
            </strong>{" "}
            — consistent with our no-win-no-fee terms above. We never charge a
            card before those conditions are met.
          </p>
        </div>
      </section>

      {/* ── 7. Limitation of liability ──────────────────────────── */}
      <section className="mx-auto w-full max-w-3xl px-5 py-14">
        <h2 className="text-2xl font-bold sm:text-3xl">
          Limitation of liability
        </h2>
        <p className="text-muted-foreground mt-3 max-w-xl">
          Quibo helps you prepare and file your claim, but you are responsible
          for your own filing and for the accuracy of the information you submit
          to HMRC. You should review everything before you file. To the fullest
          extent permitted by law, we are not liable for the outcome of your
          claim, for any HMRC decision, or for losses arising from inaccurate or
          incomplete information you provide. Nothing in these terms limits any
          liability that cannot lawfully be limited.
        </p>
      </section>

      {/* ── 8. Data & privacy ───────────────────────────────────── */}
      <section className="border-border bg-card/40 border-t">
        <div className="mx-auto w-full max-w-3xl px-5 py-14">
          <h2 className="text-2xl font-bold sm:text-3xl">Data &amp; privacy</h2>
          <p className="text-muted-foreground mt-3 max-w-xl">
            How we collect, use and protect your personal information is set out
            in our{" "}
            <Link href="/privacy" className="underline underline-offset-4">
              Privacy Policy
            </Link>
            . Quibo is registered with the ICO for data protection.
          </p>
        </div>
      </section>

      {/* ── 9. Governing law ────────────────────────────────────── */}
      <section className="mx-auto w-full max-w-3xl px-5 py-14">
        <h2 className="text-2xl font-bold sm:text-3xl">Governing law</h2>
        <p className="text-muted-foreground mt-3 max-w-xl">
          These terms are governed by the laws of England &amp; Wales, and any
          disputes will be subject to the exclusive jurisdiction of the courts
          of England &amp; Wales.
        </p>
      </section>

      {/* ── 10. Contact ─────────────────────────────────────────── */}
      <section className="mx-auto w-full max-w-3xl px-5 pb-14">
        <h2 className="text-2xl font-bold sm:text-3xl">Contact us</h2>
        <p className="text-muted-foreground mt-3 max-w-xl">
          Questions about these terms? Email us at{" "}
          <a
            href="mailto:hello@quibo.co.uk"
            className="underline underline-offset-4"
          >
            hello@quibo.co.uk
          </a>
          .
        </p>
      </section>

      {/* ── Footer ─────────────────────────────────────────────── */}
      <Footer />
    </main>
  );
}
