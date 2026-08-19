"use client";

import Link from "next/link";
import { useState } from "react";
import { CardMandateForm } from "@/components/billing/CardMandateForm";
import { Button } from "@/components/ui/button";
import {
  QUIBO_STATEMENT_DESCRIPTOR_PREFIX,
  QUIBO_STATEMENT_DESCRIPTOR_SUFFIX,
} from "@/config/billing";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { SecondCheckFlag } from "@/lib/recompute/second-check";
import type { RecomputeResult } from "@/lib/recompute/types";
import { formatPence } from "@/lib/statement-parse/money";
import { AuthorisationSummary } from "./AuthorisationSummary";

/**
 * What `POST /api/dashboard/authorise` reports about the fee.
 *
 * `"none"` means there was no mandate to charge — the case for any environment with
 * billing off, or a lead whose cohort we have not priced (a NULL cohort, which 3 of
 * the 31 live leads carry). `"skipped"` means a mandate existed but the charge gate
 * refused it. It is no longer the ordinary case for the launch cohort: they are
 * priced at £10 and do save a card.
 */
type AuthoriseOutcome = {
  charge: "succeeded" | "processing" | "failed" | "skipped" | "none";
  /** The amount charged, in pence, as stored on the payment row. */
  feePence: number | null;
};

/**
 * The thin client bridge around `AuthorisationSummary` — it owns POSTing the
 * authorisation and nothing else, exactly as `LiveQuestionsFlow` does for
 * answers.
 *
 * It sends ONLY the lead id. The figure is recomputed server-side; posting the
 * number back would let a customer authorise any figure they liked, and it
 * would render perfectly everywhere afterwards.
 */
export function AuthorisationFlow({
  leadId,
  result,
  applied,
  flags,
  needsCard = false,
  preparedReturnHref = null,
}: {
  leadId: string;
  result: RecomputeResult;
  applied: AppliedAnswers;
  flags: readonly SecondCheckFlag[];
  /**
   * Where to go to prepare the printed return, or null when that flow is dark.
   *
   * Decided SERVER-side (PAPER_POST_FLOW_ENABLED) and passed in, like
   * `needsCard` — this component never reads a flag. Offered only AFTER
   * authorising, because the prepared return is built from the authorised
   * snapshot and the page refuses without one.
   */
  preparedReturnHref?: string | null;
  /**
   * Whether a card must be saved before this customer can authorise. Decided
   * SERVER-side (billing enabled, a priced cohort, no mandate yet) — this component
   * never works out who is chargeable, it is told. Defaults false, so an existing
   * call site that passes nothing keeps the no-card screen.
   */
  needsCard?: boolean;
}) {
  const [state, setState] = useState<"idle" | "saving" | "done" | "failed">(
    "idle",
  );
  // Card capture gates the authorise step rather than following it: the charge
  // fires when they authorise, so the mandate has to exist by then.
  const [cardSaved, setCardSaved] = useState(false);
  // What happened to the money, as reported by the route. Null once authorised
  // means the response body could not be read — the authorisation still stands
  // (the route had already committed it), so this must never downgrade `done`.
  const [outcome, setOutcome] = useState<AuthoriseOutcome | null>(null);

  async function authorise() {
    setState("saving");
    try {
      const res = await fetch("/api/dashboard/authorise", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ leadId }),
      });
      if (!res.ok) {
        setState("failed");
        return;
      }
      // Read the fee outcome before settling on "done". A parse failure leaves
      // `outcome` null and shows the plain acknowledgement rather than claiming
      // anything about a card.
      setOutcome(
        (await res.json().catch(() => null)) as AuthoriseOutcome | null,
      );
      setState("done");
    } catch {
      setState("failed");
    }
  }

  if (state === "done") {
    return (
      <div className="flex flex-col gap-4">
        <p data-slot="authorised-notice" className="text-sm">
          Thanks — we&apos;ve recorded that you&apos;re happy with this figure.
          We&apos;ll check it over and be in touch about signing and posting
          your return.
        </p>

        {/* THE RECEIPT. Authorising is the moment the fee is taken, so a screen
            that acknowledges only the figure is a payment with no receipt — and
            the decline branch below is the only place a customer whose card
            failed is ever told. Both were previously invisible: the route
            already reported this and the client discarded it. */}
        {(outcome?.charge === "succeeded" ||
          outcome?.charge === "processing") &&
          outcome.feePence !== null && (
            <p data-slot="charge-receipt" className="text-sm">
              We&apos;ve taken the {formatPence(outcome.feePence)} filing fee
              from your saved card
              {outcome.charge === "processing"
                ? ", and your bank is still confirming it"
                : ""}
              . It shows on your statement as{" "}
              {QUIBO_STATEMENT_DESCRIPTOR_PREFIX}{" "}
              {QUIBO_STATEMENT_DESCRIPTOR_SUFFIX} — the account name is our
              parent company.
            </p>
          )}

        {/* Says plainly that nothing was taken AND that the authorisation is
            safe. The route saves the authorisation before charging and never
            makes it conditional on the card, so "we couldn't take payment" must
            not read as "you need to do this again". */}
        {outcome?.charge === "failed" && (
          <p data-slot="charge-failed" className="text-sm text-destructive">
            We couldn&apos;t take the filing fee from your card, so nothing has
            been charged. Your figure is authorised either way — we&apos;ll be
            in touch about payment.
          </p>
        )}

        {/* The onward step, and the reason the document pipeline now reaches
            the return at all: this link carries the AUTHORISED figure into the
            SA100, where the calculator route could only carry a self-reported
            one. Rendered only when the paper-post flow is live. */}
        {preparedReturnHref && (
          <Button
            render={<Link href={preparedReturnHref} />}
            data-slot="prepare-return-cta"
            size="block"
          >
            Prepare my return to print and post
          </Button>
        )}

        {/* Still shown afterwards: the customer has just authorised a number
            and taking it off screen the moment they do is exactly when they
            most want to re-read it. */}
        <AuthorisationSummary result={result} applied={applied} flags={flags} />
      </div>
    );
  }

  // Card first. The summary and its authorise button only appear once a mandate
  // exists, so there is no path where authorising charges a card we don't hold.
  if (needsCard && !cardSaved) {
    return (
      <div className="flex flex-col gap-4">
        <AuthorisationSummary result={result} applied={applied} flags={flags} />
        <CardMandateForm
          leadId={leadId}
          // The claim is the figure the server just recomputed, so the fee band
          // is derived from a number the customer cannot influence.
          claimPence={result.overpaidPence}
          onSaved={() => setCardSaved(true)}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {state === "failed" && (
        <p data-slot="authorise-error" className="text-sm text-destructive">
          We couldn&apos;t record that just now. Please try again — nothing
          you&apos;ve answered has been lost.
        </p>
      )}
      <AuthorisationSummary
        result={result}
        applied={applied}
        flags={flags}
        // Disabled while in flight by omitting the handler would hide the
        // button entirely (that is the provisional signal), so the guard is
        // inside `authorise` instead: a second click while saving re-POSTs,
        // and the table is append-only, so it would write a duplicate row.
        onAuthorise={state === "saving" ? () => {} : authorise}
      />
    </div>
  );
}
