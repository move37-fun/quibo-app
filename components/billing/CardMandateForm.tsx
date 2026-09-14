"use client";

/**
 * Card-mandate form (client island) — saves a card off-session for the paid
 * (test-2) flow, ready to be charged the flat filing fee later.
 *
 * MOUNTED, as of 12 Aug 2026, in components/dashboard/AuthorizationFlow.tsx — it
 * renders immediately BEFORE the authorise step, because the charge fires when the
 * customer authorises, so the mandate has to exist by then. It appears only when
 * the questions page has decided `needsCard` server-side (billing enabled AND a
 * chargeable cohort AND no mandate yet).
 *
 * ⚠️ THE LAUNCH (first-20) COHORT DOES SEE THIS NOW, as of 19 Aug 2026 — it used to
 * say they never would. Rich priced them at £10 rather than free, so they save a
 * card like anyone else; the figure rendered is `amountPence` off the mandate, so
 * they see £10 and the paid cohort sees its £49/£99 band without this component
 * knowing anything about cohorts.
 *
 * Flow: POST /api/billing/setup-intent → get { clientSecret, publishableKey,
 * paymentId, amountPence } → render Stripe Elements → present the mandate
 * authorisation text → stripe.confirmSetup to save the card. The later charge is
 * taken server-side at handover, in app/api/dashboard/authorise/route.ts, which
 * finds this payment record from the lead rather than being handed its id.
 */

import {
  Elements,
  PaymentElement,
  useElements,
  useStripe,
} from "@stripe/react-stripe-js";
import { loadStripe, type Stripe } from "@stripe/stripe-js";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  QUIBO_STATEMENT_DESCRIPTOR_PREFIX,
  QUIBO_STATEMENT_DESCRIPTOR_SUFFIX,
} from "@/config/billing";
import { formatGBP } from "@/lib/format";

// Layout only. Height comes from the Button's stock default size — this string
// used to carry height, radius and weight by hand, which is how it stayed at the
// old ~54px pill after the shared `cta` size was retired on 1 Sep 2026.
const ctaClass = "mt-5 w-full";

interface SetupIntentResponse {
  ok: boolean;
  clientSecret?: string;
  publishableKey?: string;
  paymentId?: string;
  /** The fee resolved server-side from the claim, in pence. */
  amountPence?: number;
  error?: string;
}

export function CardMandateForm({
  leadId,
  claimPence,
  onSaved,
}: {
  /**
   * Required: the server reads this lead's cohort to decide whether a mandate is
   * allowed at all. There is deliberately no `cohort` prop — the client cannot name
   * the value that decides whether it can be charged.
   */
  leadId: string;
  /**
   * The claim being made — estimated refund, in integer pence. Required: the fee
   * is banded by claim size, and the server refuses a mandate without it rather
   * than pricing a guess.
   */
  claimPence: number;
  /** Called with our payment record id once the card is saved. */
  onSaved?: (paymentId: string) => void;
}) {
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const [amountPence, setAmountPence] = useState<number | null>(null);
  const [stripePromise, setStripePromise] =
    useState<Promise<Stripe | null> | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Mint the SetupIntent on mount and load Stripe.js with the returned key.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/billing/setup-intent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          // No cohort: the server resolves it from leadId. Sending one would be
          // ignored, and offering the field at all invites someone to trust it.
          // NO email. The server reads the magic-link-verified address off the
          // session instead, so there is no client-supplied identity to send —
          // and nothing here could name a different customer's address.
          body: JSON.stringify({ leadId, claimPence }),
        });
        const data = (await res.json()) as SetupIntentResponse;
        if (cancelled) return;
        // amountPence is checked alongside the rest: without it there is no figure
        // to show, and a mandate form that cannot state its own amount must not
        // render at all.
        if (
          !data.ok ||
          !data.clientSecret ||
          !data.publishableKey ||
          !data.paymentId ||
          typeof data.amountPence !== "number"
        ) {
          setError(data.error ?? "Could not start payment setup.");
          return;
        }
        setClientSecret(data.clientSecret);
        setPaymentId(data.paymentId);
        setAmountPence(data.amountPence);
        setStripePromise(loadStripe(data.publishableKey));
      } catch {
        if (!cancelled) setError("Network error. Please try again.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [leadId, claimPence]);

  if (error) {
    return (
      <Card className="rounded-3xl p-5 sm:p-6">
        <p className="text-destructive text-sm font-medium">{error}</p>
      </Card>
    );
  }

  if (!clientSecret || !stripePromise || !paymentId || amountPence === null) {
    return (
      <Card className="rounded-3xl p-5 sm:p-6">
        <p className="text-muted-foreground text-sm">Loading secure payment…</p>
      </Card>
    );
  }

  return (
    <Card className="rounded-3xl p-5 shadow-xl shadow-black/10 sm:p-6">
      <Elements stripe={stripePromise} options={{ clientSecret }}>
        <MandateFields
          paymentId={paymentId}
          amountPence={amountPence}
          onSaved={onSaved}
        />
      </Elements>
    </Card>
  );
}

function MandateFields({
  paymentId,
  amountPence,
  onSaved,
}: {
  paymentId: string;
  /** The fee the server resolved and stored — the figure actually authorised. */
  amountPence: number;
  onSaved?: (paymentId: string) => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!stripe || !elements) return;
    setSubmitting(true);
    setError(null);

    const { error: confirmError } = await stripe.confirmSetup({
      elements,
      // No full-page redirect for card setup; handle inline.
      redirect: "if_required",
    });

    setSubmitting(false);
    if (confirmError) {
      setError(
        confirmError.message ?? "Could not save your card. Please try again.",
      );
      return;
    }
    onSaved?.(paymentId);
  }

  return (
    <form onSubmit={onSubmit}>
      <h2 className="text-2xl font-bold">Save your card</h2>
      <p className="text-muted-foreground mt-1 text-sm">
        We&apos;ll only take our {formatGBP(amountPence / 100)} fee when your
        return is ready to file. Nothing is charged now.
      </p>

      <div className="mt-4">
        <PaymentElement />
      </div>

      {/*
        Mandate authorisation — required to charge a saved card off-session, and
        the operative sentence if a charge is ever disputed, so the amount and the
        trigger must both be exact. The trigger is Rich's, 12 Aug 2026: "once we
        give them the file to load into HMRC website we charge, if for any reason
        they choose not generate file we dont". Note the subbie files it himself on
        HMRC's site, so "when your return is filed" would name an event we never
        observe. app/terms/page.tsx now states this SAME trigger ("When we charge"),
        so the mandate sentence and the published terms agree — keep them in step:
        if this sentence changes, that section changes with it.

        Aaron reviewed this description on 13 Aug 2026 ("this should be ok"), with
        one forward-looking caveat: "we are going to look into them submitting
        through our software, so will need re wording then." If in-app submission is
        ever built, "once we hand you your completed return to file with HMRC"
        describes an event that no longer happens — this sentence and Terms section
        3 both have to change, together.
      */}
      <p className="text-muted-foreground mt-4 text-xs leading-snug">
        By saving your card, you authorise Quibo to charge{" "}
        {formatGBP(amountPence / 100)} to this card once we hand you your
        completed return to file with HMRC. This is a one-off charge: no
        subscription, and nothing is taken before then. If we never produce your
        return, you are never charged.
      </p>

      {/*
        Statement-line disclosure. Quibo bills through a Stripe account shared
        with other products, whose account-wide descriptor is not ours to change,
        so the charge reads MOVE37 first and QUIBO only as a suffix. Saying so
        here is what stops an unrecognised bank-statement line becoming a
        chargeback — the suffix alone does not. See
        QUIBO_STATEMENT_DESCRIPTOR_SUFFIX in config/billing.ts; do not remove one
        without the other.
      */}
      <p className="text-muted-foreground mt-2 text-xs leading-snug">
        On your bank statement this payment appears as{" "}
        <span className="text-foreground font-semibold">
          {QUIBO_STATEMENT_DESCRIPTOR_PREFIX}{" "}
          {QUIBO_STATEMENT_DESCRIPTOR_SUFFIX}
        </span>
        {": "}
        {QUIBO_STATEMENT_DESCRIPTOR_PREFIX} is the payment account Quibo bills
        through.
      </p>

      {error && (
        <p className="text-destructive mt-3 text-sm font-medium">{error}</p>
      )}

      <Button
        type="submit"
        disabled={!stripe || submitting}
        className={ctaClass}
      >
        {submitting ? "Saving…" : "Save my card"}
      </Button>
    </form>
  );
}
