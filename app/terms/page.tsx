/**
 * Terms of Service — static, prose-only page mirroring app/about/page.tsx.
 *
 * Customer-facing contract wording. Changes to the fee-back promise or
 * cancellation rights need named business/legal review before live checkout.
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
    "Quibo's terms for CIS return preparation, including offer prices, payment timing, cancellation and refunds.",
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
          <p className="text-muted-foreground mt-3 max-w-xl">
            We charge a fixed fee for each CIS return service:{" "}
            <strong>never</strong> a percentage of your refund, and never a cut
            of what you get back.
          </p>
          <p className="text-muted-foreground mt-4 max-w-xl">
            The standard calculator journey costs <strong>£49</strong> if the
            claim we prepare is under £999, or <strong>£99</strong> if it is
            £999 or more, unless you already hold a different promotional price.
            A price already shown and saved for your case does not change. The
            special upfront self-service offer costs <strong>£49</strong>; the
            guided preparation offer costs <strong>£149</strong>. Your checkout
            shows the exact one-off price before you pay. There are no hidden
            extras.
          </p>
        </div>
      </section>

      {/* ── 3. When we charge ───────────────────────────────────── */}
      <section className="mx-auto w-full max-w-3xl px-5 py-14">
        <h2 className="text-2xl font-bold sm:text-3xl">When we charge</h2>
        <p className="text-muted-foreground mt-3 max-w-xl">
          On the standard calculator journey, we charge when you confirm the
          one-off fee at the return step. Once payment succeeds, you can access
          your online filing guide to enter your figures on HMRC’s website
          yourself.
        </p>
        <p className="text-muted-foreground mt-4 max-w-xl">
          The £49 upfront and £149 guided offers are charged through Stripe
          Checkout before work starts. On the £49 offer, payment opens the
          document and questions journey. On the £149 offer, payment starts our
          guided preparation and we contact you about your statements. You
          submit your return to HMRC yourself.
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
          We do not wait for HMRC to pay you before we charge. No estimate is a
          promise of an HMRC refund. The full-fee refund promise for the two
          upfront offers is set out below.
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
        <p className="text-muted-foreground mt-3 max-w-xl">
          You can cancel within 14 days of placing your paid order without
          giving a reason. We refund the full Quibo fee even if you asked us to
          start work immediately. We do not deduct the value of work done in
          that period.
        </p>
        <p className="text-muted-foreground mt-4 max-w-xl">
          After 14 days, you can still cancel for a full refund before you open
          your filing guide on the standard and £49 journeys. On the £149 guided
          offer, you can cancel for a full refund before we provide your
          completed return figures and filing guidance. These extra promises do
          not reduce your statutory rights if our service falls short.
        </p>
        <p className="text-muted-foreground mt-4 max-w-xl">
          For either upfront offer, we also refund your full Quibo fee if your
          records show you are not eligible for a CIS return. If HMRC&apos;s
          final decision on the return is no refund, or a refund smaller than
          your Quibo fee, we refund your full Quibo fee. This is a refund of our
          fee, not a guarantee that HMRC will pay a refund.
        </p>
        <p className="text-muted-foreground mt-4 max-w-xl">
          To cancel or claim a fee refund, email{" "}
          <a
            className="underline underline-offset-4"
            href="mailto:hello@quibo.co.uk"
          >
            hello@quibo.co.uk
          </a>{" "}
          from the address used for your case. For an HMRC outcome claim,
          include the decision showing the refund amount; you may redact tax
          identifiers. We review the request and return any refund due to the
          original payment method. For a cancellation within 14 days, we issue
          the refund without undue delay and within 14 days of your notice.
        </p>
      </section>

      {/* ── 6. Stored-card mandate ──────────────────────────────── */}
      <section className="border-border bg-card/40 border-t">
        <div className="mx-auto w-full max-w-3xl px-5 py-14">
          <h2 className="text-2xl font-bold sm:text-3xl">Your card</h2>
          <p className="text-muted-foreground mt-3 max-w-xl">
            On the standard calculator journey, saving a payment card does not
            take payment. We show you the exact one-off fee before the Pay
            button. We charge that saved card when you confirm payment.
          </p>
          {/* Not decoration: this describes a guarantee the code enforces. The
              fee is resolved once in createMandate and persisted as
              payments.amountPence; chargeFilingFee charges that stored figure,
              so a later pricing change cannot re-price an already-saved card.
              See .claude/rules/billing.md. */}
          <p className="text-muted-foreground mt-4 max-w-xl">
            The amount shown when you saved the card does not change afterwards.
            The £49 and £149 upfront offers take payment in Stripe Checkout
            instead of saving a card for a later fee. If we cannot provide the
            service after payment, we refund the fee.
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
          incomplete information you provide. The fee-back promise above still
          applies. Nothing in these terms limits any liability that cannot
          lawfully be limited.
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
