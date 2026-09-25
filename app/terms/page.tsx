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

// Rendered per request, never prerendered. The Navbar's account link renders
// behind CUSTOMER_DASHBOARD_ENABLED, a Worker var that does not exist during
// `next build` — prerendering this page would bake the flag as false and drop
// the only way into an account. See components/site/Navbar.tsx.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Terms & Conditions | Quibo",
  description:
    "The terms for using Quibo: software that helps UK construction subcontractors prepare and file their own CIS tax refund. Fixed fee charged at handover, full refund until you download your return, refund paid to your own account.",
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
            helps you prepare and file your own CIS tax refund. You stay in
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
          the slow, fiddly part (the digging, the sorting and the paperwork),
          but you file your own claim with HMRC and you remain responsible for
          it. We are not your accountant and we don&apos;t replace regulated tax
          advice.
        </p>
      </section>

      {/* ── 2. Our fee ──────────────────────────────────────────── */}
      <section className="border-border bg-card/40 border-t">
        <div className="mx-auto w-full max-w-3xl px-5 py-14">
          <h2 className="text-2xl font-bold sm:text-3xl">
            A fixed fee, never a percentage
          </h2>
          {/* Aaron, 13 Aug 2026, on the first draft of this section: "The second
              sentence contradicts the first. You say the fee doesn't grow with
              the refund, but then say if your refund is over £999 the fee rises
              to £99." He is right — the band is set from the claim, which IS the
              refund being claimed, so "our fee does not grow with it" was false.
              The honest version of that claim is the CAP: £99 is the ceiling, so
              say that instead of denying the step exists. */}
          <p className="text-muted-foreground mt-3 max-w-xl">
            We charge a single, fixed fee for using Quibo:{" "}
            <strong>never</strong> a percentage of your refund, and never a cut
            of what you get back.
          </p>
          <p className="text-muted-foreground mt-4 max-w-xl">
            Our standard prices depend on the size of the claim we prepare:
            <strong> £49</strong> where the claim is under £999, and{" "}
            <strong>£99</strong> where it is £999 or more. That is the whole of
            the standard pricing:{" "}
            <strong>£99 is the most we charge under these bands</strong>,
            however large your refund turns out to be.
          </p>
          <p className="text-muted-foreground mt-4 max-w-xl">
            If you joined the Quibo waitlist, your fee is 50% of the launch
            price once that price is announced. If halving it leaves half a
            penny, we round up to the next penny. The exact fee will be shown
            before you save a card, with no hidden extras.
          </p>
        </div>
      </section>

      {/* ── 3. When we charge ───────────────────────────────────── */}
      {/* The charge trigger is HANDOVER of the completed return, not HMRC
          confirming a refund — Rich's decision, 12 Aug 2026. The old "no win,
          no fee" heading and claim are gone deliberately: nothing in the
          codebase can tell whether HMRC has paid (we are not the subbie's
          agent, so HMRC tells us nothing), so the previous wording promised a
          condition we cannot observe. Mirrors app/api/dashboard/authorize. */}
      <section className="mx-auto w-full max-w-3xl px-5 py-14">
        <h2 className="text-2xl font-bold sm:text-3xl">When we charge</h2>
        <p className="text-muted-foreground mt-3 max-w-xl">
          We charge when your return is ready: the moment we hand you the
          completed return to submit to HMRC. That is the point at which our
          work is done and yours begins. You submit it yourself, on HMRC&apos;s
          website, in your own name.
        </p>
        <p className="text-muted-foreground mt-4 max-w-xl">
          If we never produce a return for you, we never charge you. If you
          check your figure and go no further, there is nothing to pay.
        </p>
        {/* Aaron, 13 Aug 2026, Q4: "Remove this, it implies our figures can be
            wrong." The cut sentence was "Our estimate is deliberately
            conservative and always labelled an estimate — but HMRC decides what
            you are owed, and that decision can differ from any estimate."
            His objection is to it sitting HERE, in the section that takes money.
            The disclaimer itself is NOT dropped — section 4 below ("Estimates,
            not guarantees") is pre-existing, unchanged, and says the same thing
            in its own right; removing that would leave us charging with no
            estimate caveat anywhere, which is worse for us, not better. So the
            caveat keeps its own section and this paragraph points at it. */}
        <p className="text-muted-foreground mt-4 max-w-xl">
          We do not wait for HMRC to pay you before we charge, and we do not
          promise that your refund will be larger than our fee: see{" "}
          <em>Estimates, not guarantees</em> below.
        </p>
        <p className="text-muted-foreground mt-4 max-w-xl">
          Your refund is always paid directly to your own bank account by HMRC.
          Quibo never receives your refund and never nominates itself to be paid
          on your behalf. The money goes to you.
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
            refund is determined by HMRC and is subject to their review. We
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
        {/* The old second sentence ("and no fee has yet become due") was doing
            all the work: under the previous HMRC-confirmed trigger a fee almost
            never became due inside 14 days, so the clause never fired. Charging
            at handover means it becomes due INSIDE the window for nearly every
            customer, so the policy below replaces it. Rich, 12 Aug 2026: "they
            can cancel for refund anytime before they open the file for HMRC".
            Deliberately MORE generous than the statutory minimum — we take no
            express request to start work and no acknowledgement of losing the
            right, so this gives away at least as much as the statutory right
            would. "Download" and not "open" because a download is the event we
            can actually evidence. */}
        <p className="text-muted-foreground mt-3 max-w-xl">
          You have a statutory right to cancel within 14 days of signing up,
          without giving a reason.
        </p>
        <p className="text-muted-foreground mt-4 max-w-xl">
          On top of that, you can cancel for a{" "}
          <strong>
            full refund at any time before you download your completed return
          </strong>
          {", "}
          even after we have prepared it, and even after we have taken the fee.
          Once you have downloaded it, the work has been delivered to you and
          the fee stands.
        </p>
        <p className="text-muted-foreground mt-4 max-w-xl">
          If you cancel before we have prepared anything, there is nothing to
          pay.
        </p>
      </section>

      {/* ── 6. Stored-card mandate ──────────────────────────────── */}
      <section className="border-border bg-card/40 border-t">
        <div className="mx-auto w-full max-w-3xl px-5 py-14">
          <h2 className="text-2xl font-bold sm:text-3xl">Saving your card</h2>
          <p className="text-muted-foreground mt-3 max-w-xl">
            When you save a payment card with us, you pre-authorise us to charge
            our fee to that card off-session (without you needing to be
            present). We will only ever make that charge{" "}
            <strong>
              once we have handed you your completed return to submit
            </strong>
            {", "}
            consistent with &quot;When we charge&quot; above.
          </p>
          {/* Not decoration: this describes a guarantee the code enforces. The
              fee is resolved once in createMandate and persisted as
              payments.amountPence; chargeFilingFee charges that stored figure,
              so a later pricing change cannot re-price an already-saved card.
              See .claude/rules/billing.md. */}
          <p className="text-muted-foreground mt-4 max-w-xl">
            The amount is the one shown to you at the moment you saved your
            card, and it does not change afterwards. If we never produce your
            return, your card is never charged, and if you change your mind
            before you download it we refund you in full.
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
