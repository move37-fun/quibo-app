/**
 * Privacy Policy — static, prose-only page mirroring app/terms/page.tsx.
 *
 * ⚠️ TEMPLATE COPY, NOT LEGAL ADVICE. This is a plain-English first draft of
 * how the product handles personal data today (lead capture, plus refund
 * prep via Open Banking once that bank feed launches — it hasn't yet), but
 * it MUST be reviewed by a solicitor before launch — the /terms + /privacy
 * legal review is tracked as a separate task.
 */

import type { Metadata } from "next";
import Link from "next/link";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { AI_PARSE_ENABLED } from "@/config/ai-parse";
import {
  FILING_DRAFT_RETENTION_DAYS,
  PREPARED_RETURN_PDF_RETENTION_DAYS,
  RETURN_RECORD_RETENTION_PERIOD,
} from "@/config/retention";
import {
  ANTHROPIC_NAME,
  requiresTransferSafeguard,
  type Subprocessor,
  subprocessorsByStatus,
} from "@/config/subprocessors";

// Rendered per request, never prerendered. The Navbar's account link renders
// behind CUSTOMER_DASHBOARD_ENABLED, a Worker var that does not exist during
// `next build` — prerendering this page would bake the flag as false and drop
// the only way into an account. See components/site/Navbar.tsx.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Privacy Policy | Quibo",
  description:
    "How Quibo (a product of Allen Living Limited) collects, uses and protects your data: lead capture, our planned FCA-regulated Open Banking connection, lawful basis, sharing, retention and your rights.",
};

/**
 * Bumped BY HAND when this policy changes — deliberately not `new Date()`.
 *
 * These pages are dynamically server-rendered, so a computed date would advance
 * on every deploy with no policy change. On a legal page that date is the
 * evidence of when a disclosure was published, so it has to be a decision.
 */
const LAST_UPDATED = "30 October 2026";

/**
 * One sub-processor as a list item: who, what for, where, and — for a
 * third-country recipient — the safeguard that covers the transfer.
 *
 * For a `planned` entry, "Processed in ..." and "Covered by ..." both read as
 * a live, present-tense claim about a transfer that isn't happening — exactly
 * the alarming-direction overstatement this disclosure exists to avoid. The
 * surrounding "Planned, but not in use yet" heading does some of that work,
 * but a reader skimming bullets can miss it, so each planned bullet also
 * carries its own conditional phrasing ("Would be processed in ...", "...
 * would be covered by ...").
 *
 * Anthropic is a narrower case of the same trap: it is correctly `active` (the
 * CI gate in test/subprocessors-gate.test.ts forces that status the moment a
 * transport exists in the tree), but AI_PARSE_ENABLED ships off in every
 * environment, so no statement is actually being sent yet. Rather than soften
 * the "handling your data today" heading — which would understate the three
 * entries for which that IS true — this entry alone carries one extra clause
 * tied to the live flag, so it corrects itself the moment the flag flips on.
 */
function SubprocessorItem({ entry }: { entry: Subprocessor }) {
  const isPlanned = entry.status === "planned";
  const isDormantAnthropic = entry.name === ANTHROPIC_NAME && !AI_PARSE_ENABLED;
  return (
    <li>
      <strong>{entry.name}</strong>: {entry.purpose}.{" "}
      {isPlanned ? "Would be processed" : "Processed"} in {entry.location}.
      {requiresTransferSafeguard(entry) && entry.transferMechanism
        ? ` ${isPlanned ? "Would be covered" : "Covered"} by ${entry.transferMechanism}.`
        : null}
      {isDormantAnthropic
        ? " Statement transcription is not switched on yet, so no statement of yours has been sent to them."
        : null}
    </li>
  );
}

export default function Privacy() {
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
          <h1 className="text-4xl font-bold sm:text-6xl">Privacy Policy</h1>

          <p className="text-muted-foreground mt-3 text-sm">
            Last updated: {LAST_UPDATED}
          </p>

          <p className="text-muted-foreground mt-5 max-w-xl text-lg">
            This explains, in plain English, what data Quibo collects, why we
            use it, who we share it with and the control you have over it. Quibo
            is software that helps you prepare and file your own CIS tax refund.
            You stay in control the whole way, and the refund is paid straight
            into your own account.
          </p>
        </div>
      </section>

      {/* ── 1. Who we are ───────────────────────────────────────── */}
      <section className="mx-auto w-full max-w-3xl px-5 py-14">
        <h2 className="text-2xl font-bold sm:text-3xl">Who we are</h2>
        <p className="text-muted-foreground mt-3 max-w-xl">
          Quibo is a product of Allen Living Limited, a company registered in
          England &amp; Wales (Companies House number 14787139). Allen Living
          Limited is the <strong>data controller</strong> for the personal data
          described here, and is registered with the Information
          Commissioner&apos;s Office (ICO) under registration number ZC177345.
        </p>
        <p className="text-muted-foreground mt-4 max-w-xl">
          If you have any question about your data or this policy, you can reach
          us at{" "}
          <a
            href="mailto:hello@quibo.co.uk"
            className="underline underline-offset-4"
          >
            hello@quibo.co.uk
          </a>
          .
        </p>
      </section>

      {/* ── 2. What we collect ──────────────────────────────────── */}
      <section className="border-border bg-card/40 border-t">
        <div className="mx-auto w-full max-w-3xl px-5 py-14">
          <h2 className="text-2xl font-bold sm:text-3xl">What we collect</h2>
          {/*
            A CLOSED ENUMERATION, and the one a subbie is sent to from the Facebook
            form's own privacy link — so it has to name every field that form asks
            for, not just the ones the calculator asks for.

            "the rough monthly pay you tell us" is recorded in an append-only
            question submission by the lead-form intake path, and
            it lands here DELIBERATELY AHEAD OF COLLECTION: the campaign 3 form gains
            its fourth question next, and you disclose before you collect, never
            after. This is the opposite case from the built-but-dark VENDOR trap in
            .claude/rules/privacy.md — that one names a recipient we are not yet
            sharing with; this one names a field we are about to ask for.

            "or answer one of our ads" widens the opening clause for the same reason:
            that form is not the calculator, and the old wording covered only people
            who arrived through it.
          */}
          <p className="text-muted-foreground mt-3 max-w-xl">
            When you use the calculator, or answer one of our ads, and ask us to
            follow up, we collect the lead details you give us: your name, email
            address, mobile number, your trade, the rough monthly pay you tell
            us, the consent you give us, and any referral code you arrived with.
          </p>
          <p className="text-muted-foreground mt-4 max-w-xl">
            If you go on to become a customer and ask us to prepare a refund
            claim, we also process the information needed to do that work:
          </p>
          <p className="text-muted-foreground mt-4 max-w-xl">
            When we send you a Quibo link on WhatsApp, we may record whether the
            link was followed and when. This helps us see where someone may need
            help completing their request. Automatic link previews are excluded
            where we can identify them, so a click record is not proof of who
            opened the link.
          </p>
          <ul className="text-muted-foreground mt-4 max-w-xl list-disc space-y-2 pl-5">
            <li>
              your bank transaction data, accessed through FCA-regulated UK Open
              Banking, once our bank connection launches: no bank is connected
              today (see below);
            </li>
            <li>any bank statement images you upload;</li>
            <li>your CIS figures (the tax deducted from your pay); and</li>
            <li>
              the answers you give to the questionnaire we use to put your claim
              together.
            </li>
          </ul>
        </div>
      </section>

      {/* ── 3. Bank data and Open Banking ───────────────────────── */}
      <section className="mx-auto w-full max-w-3xl px-5 py-14">
        <h2 className="text-2xl font-bold sm:text-3xl">
          Bank data and Open Banking
        </h2>
        <p className="text-muted-foreground mt-3 max-w-xl">
          This feature has not launched yet: no bank is connected today.
        </p>
        <p className="text-muted-foreground mt-4 max-w-xl">
          When you choose to connect your bank, we read your transactions
          through an <strong>FCA-regulated Open Banking provider</strong>, and
          only with your explicit consent. You give that consent through your
          own bank, and you can withdraw it at any time.
        </p>
        {/*
          Describes a SINGLE ATTENDED PULL, which is what the bank feed actually
          does: one read at connect time, then `/item/remove` on both the success
          and failure paths (app/api/bank-feed/callback/route.ts). Do NOT restore
          the "consent is re-confirmed every 90 days" wording this replaced — the
          90-day rule governs UNATTENDED refresh, which we deliberately never do,
          so it described continuing access we do not have and overstated our
          reach into someone's account.
        */}
        <p className="text-muted-foreground mt-4 max-w-xl">
          We read your transactions once, at the moment you connect, and close
          the connection straight away. There is no ongoing access to your
          account and nothing keeps running in the background afterwards. If we
          ever need to look again, we have to ask you to connect again. We never
          see or store your bank login details. Your bank data is encrypted at
          rest and we keep it to the minimum needed to prepare your claim. We
          don&apos;t pull in more than the work requires.
        </p>
      </section>

      {/* ── 4. Why we use your data ─────────────────────────────── */}
      <section className="border-border bg-card/40 border-t">
        <div className="mx-auto w-full max-w-3xl px-5 py-14">
          <h2 className="text-2xl font-bold sm:text-3xl">
            Why we use your data
          </h2>
          <p className="text-muted-foreground mt-3 max-w-xl">
            We rely on your <strong>consent</strong> to send you marketing: the
            follow-up about your estimate and what you could be owed. You can
            withdraw that consent whenever you like.
          </p>
          <p className="text-muted-foreground mt-4 max-w-xl">
            When you ask us to prepare your refund claim, we use your data to
            deliver that service to you (our <strong>contract</strong> with you)
            and for our <strong>legitimate interests</strong> in running and
            improving it. We only use your data for the reasons set out in this
            policy.
          </p>
        </div>
      </section>

      {/* ── 5. Who we share it with ─────────────────────────────── */}
      <section className="mx-auto w-full max-w-3xl px-5 py-14">
        <h2 className="text-2xl font-bold sm:text-3xl">Who we share it with</h2>
        <p className="text-muted-foreground mt-3 max-w-xl">
          We share your data only with the service providers who help us run
          Quibo, and only so they can do that job for us. These are the ones
          handling your data today:
        </p>
        <ul className="text-muted-foreground mt-4 max-w-xl list-disc space-y-2 pl-5">
          {subprocessorsByStatus("active").map((entry) => (
            <SubprocessorItem key={entry.name} entry={entry} />
          ))}
        </ul>

        {/* ABLM is the one active recipient that is not infrastructure, and the
            bullet list flattens that distinction: a reader skimming five
            hosting and messaging vendors will not register that one of them is
            a human accountant reading their bank statements. Deliberately
            describes the ARRANGEMENT ("inside our own system") rather than
            promising a mechanism — admin access can mint a document download,
            so "they keep no copy" would be a reassuring-direction claim we
            cannot enforce. See config/subprocessors.ts. */}
        <p className="text-muted-foreground mt-4 max-w-xl">
          One of these is a person, not a piece of software. ABLM Associates Ltd
          are chartered certified accountants, and one of their accountants
          checks the expenses and figures we prepare for you. That is how we
          make sure a claim is right before you sign it. They review your case
          inside our own system, rather than us emailing your documents out.
        </p>

        <h3 className="mt-8 text-lg font-semibold">
          Planned, but not in use yet
        </h3>
        <p className="text-muted-foreground mt-3 max-w-xl">
          These are the providers we have lined up for features that
          haven&apos;t launched. They hold none of your data today, and
          we&apos;ll update this page before any of them do:
        </p>
        <ul className="text-muted-foreground mt-4 max-w-xl list-disc space-y-2 pl-5">
          {subprocessorsByStatus("planned").map((entry) => (
            <SubprocessorItem key={entry.name} entry={entry} />
          ))}
        </ul>

        <p className="text-muted-foreground mt-4 max-w-xl">
          We <strong>never sell your data</strong>. And your refund is always
          paid into your own bank account. It is never nominated to us.
        </p>
      </section>

      {/* ── 5b. Where your data goes ─────────────────────────────
          Deliberately kept as its own light section (not folded into §5,
          and not carrying §5/§6's shaded bg-card/40 treatment) — two
          consecutive shaded sections read as one taller band, and this
          disclosure needs to stay at <h2> where a data subject can find it. */}
      <section className="mx-auto w-full max-w-3xl px-5 py-14">
        <h2 className="text-2xl font-bold sm:text-3xl">Where your data goes</h2>
        <p className="text-muted-foreground mt-3 max-w-xl">
          Some of the providers handling your data today are based outside the
          UK, or are US-owned, which means your data can be transferred abroad.
          Where that happens we rely on the safeguards UK data protection law
          requires (the Standard Contractual Clauses together with the UK
          International Data Transfer Addendum), so your data keeps the same
          protection it has here.
        </p>
        <p className="text-muted-foreground mt-4 max-w-xl">
          Each affected provider above names its safeguard inline. If you&apos;d
          like a copy of the safeguards for any of them, email us at{" "}
          <a
            href="mailto:hello@quibo.co.uk"
            className="underline underline-offset-4"
          >
            hello@quibo.co.uk
          </a>
          .
        </p>
      </section>

      {/* ── 6. How long we keep it ──────────────────────────────── */}
      <section className="border-border bg-card/40 border-t">
        <div className="mx-auto w-full max-w-3xl px-5 py-14">
          <h2 className="text-2xl font-bold sm:text-3xl">
            How long we keep it
          </h2>
          {/* ONE PERIOD PER CATEGORY — deliberately no single "how long we keep your
              data" figure. Aaron's reservation on the point-of-entry draft (2026-08-10)
              was that telling someone we keep "the records behind your claim" sounds
              like it covers the source documents they uploaded, so separating the two is
              the whole purpose of this section. The identity screen
              (components/file-help/PrepareReturnForm.tsx) states the same split at the
              point of collection, and both read config/retention.ts so the figures
              cannot drift apart. The period is wrapped in <strong> rather than
              interpolated bare into the prose so Biome keeps the space around it. */}
          <p className="text-muted-foreground mt-3 max-w-xl">
            It depends on what the data is. Our own workings and your source
            documents are not the same thing, so they are not kept for the same
            length of time.
          </p>
          <ul className="text-muted-foreground mt-4 max-w-xl list-disc space-y-3 pl-5">
            <li>
              <strong>Your filing draft</strong>: we save the identity and
              optional repayment details you enter for up to{" "}
              {FILING_DRAFT_RETENTION_DAYS}
              days so you can resume before payment.
            </li>
            <li>
              <strong>Your filing guide</strong>: your confirmed financial
              figures are saved with your purchase so you can return to the
              table after payment. Personal and repayment details are completed
              directly on HMRC’s website. We may retain private preparation
              records for up to {PREPARED_RETURN_PDF_RETENTION_DAYS} days; these
              are not the customer filing deliverable. Keep your supporting
              records and HMRC submission confirmation.
            </li>
            <li>
              <strong>Our workings</strong>: the figures that go in each box of
              your return, and how we arrived at them. We keep these for{" "}
              <strong>{RETURN_RECORD_RETENTION_PERIOD}</strong> after the end of
              the tax year they cover, because that is how long HMRC can ask
              questions about a return and so how long we need to be able to
              show how your figures were reached. After that we delete them.
            </li>
            <li>
              <strong>Your CIS deduction statements</strong>: the proof of the
              tax already taken off you. We keep these for the same period, for
              the same reason: they are the evidence the whole claim rests on.
            </li>
            <li>
              <strong>Your bank statements and receipts</strong>: we use these
              to work out your figures, and they are not part of the record
              above. We do not undertake to hold them for you, so keep your own
              copies: if HMRC asks to see them, it asks you, not us. You can ask
              us to delete anything you have uploaded at any time.
            </li>
            <li>
              <strong>WhatsApp link activity</strong>: we keep the link and any
              recorded click with the related message while managing your
              enquiry. When that message history is deleted, we delete its link
              activity too.
            </li>
          </ul>
          <p className="text-muted-foreground mt-4 max-w-xl">
            Whatever we do hold is stored securely, and we never sell or rent
            your data.
          </p>
        </div>
      </section>

      {/* ── 7. Your rights ──────────────────────────────────────── */}
      <section className="mx-auto w-full max-w-3xl px-5 py-14">
        <h2 className="text-2xl font-bold sm:text-3xl">Your rights</h2>
        <p className="text-muted-foreground mt-3 max-w-xl">
          You have the right to ask us to:
        </p>
        <ul className="text-muted-foreground mt-4 max-w-xl list-disc space-y-2 pl-5">
          <li>see the personal data we hold about you;</li>
          <li>correct anything that&apos;s wrong;</li>
          <li>delete your data; and</li>
          <li>withdraw your consent at any time.</li>
        </ul>
        <p className="text-muted-foreground mt-4 max-w-xl">
          To exercise any of these, email us at{" "}
          <a
            href="mailto:hello@quibo.co.uk"
            className="underline underline-offset-4"
          >
            hello@quibo.co.uk
          </a>
          . If you&apos;re not happy with how we&apos;ve handled your data, you
          can complain to the ICO at{" "}
          <a
            href="https://ico.org.uk"
            className="underline underline-offset-4"
            rel="nofollow noopener"
            target="_blank"
          >
            ico.org.uk
          </a>
          .
        </p>
      </section>

      {/* ── 8. Contact ──────────────────────────────────────────── */}
      <section className="mx-auto w-full max-w-3xl px-5 pb-14">
        <h2 className="text-2xl font-bold sm:text-3xl">Contact us</h2>
        <p className="text-muted-foreground mt-3 max-w-xl">
          Questions about your data or this policy? Email us at{" "}
          <a
            href="mailto:hello@quibo.co.uk"
            className="underline underline-offset-4"
          >
            hello@quibo.co.uk
          </a>
          . Our{" "}
          <Link href="/terms" className="underline underline-offset-4">
            Terms &amp; Conditions
          </Link>{" "}
          explain how the service itself works.
        </p>
      </section>

      {/* ── Footer ─────────────────────────────────────────────── */}
      <Footer />
    </main>
  );
}
