"use client";

/**
 * Card-mandate form (client island) — saves a card off-session for the paid
 * (test-2) flow, ready to be charged the flat filing fee later.
 *
 * ⚠️ BUILT BUT NOT MOUNTED. Nothing in the app imports this component yet —
 * exactly like components/declaration/DeclarationGate.tsx. It exists so a future
 * cohort-aware filing flow can drop it in. Mounting it in the FREE First-20 flow
 * would risk charging that cohort, which must never happen (see config/billing.ts).
 *
 * Flow: POST /api/billing/setup-intent → get { clientSecret, publishableKey,
 * paymentId } → render Stripe Elements → present the mandate authorisation text →
 * stripe.confirmSetup to save the card. The later charge is taken server-side via
 * lib/billing/charge.ts (POST /api/billing/charge) using this paymentId.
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
  PAID_COHORT,
  QUIBO_FEE_AMOUNT,
  QUIBO_STATEMENT_DESCRIPTOR_PREFIX,
  QUIBO_STATEMENT_DESCRIPTOR_SUFFIX,
} from "@/config/billing";
import { formatGBP } from "@/lib/format";

const ctaClass = "mt-5 h-auto w-full rounded-full py-3.5 text-base font-bold";

interface SetupIntentResponse {
  ok: boolean;
  clientSecret?: string;
  publishableKey?: string;
  paymentId?: string;
  error?: string;
}

export function CardMandateForm({
  leadId,
  email,
  cohort = PAID_COHORT,
  onSaved,
}: {
  leadId?: string;
  email?: string;
  /** Cohort tag; defaults to the paid cohort. Non-paid cohorts are refused server-side. */
  cohort?: string;
  /** Called with our payment record id once the card is saved. */
  onSaved?: (paymentId: string) => void;
}) {
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [paymentId, setPaymentId] = useState<string | null>(null);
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
          body: JSON.stringify({ leadId, email, cohort }),
        });
        const data = (await res.json()) as SetupIntentResponse;
        if (cancelled) return;
        if (
          !data.ok ||
          !data.clientSecret ||
          !data.publishableKey ||
          !data.paymentId
        ) {
          setError(data.error ?? "Could not start payment setup.");
          return;
        }
        setClientSecret(data.clientSecret);
        setPaymentId(data.paymentId);
        setStripePromise(loadStripe(data.publishableKey));
      } catch {
        if (!cancelled) setError("Network error. Please try again.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [leadId, email, cohort]);

  if (error) {
    return (
      <Card className="rounded-3xl p-5 sm:p-6">
        <p className="text-destructive text-sm font-medium">{error}</p>
      </Card>
    );
  }

  if (!clientSecret || !stripePromise || !paymentId) {
    return (
      <Card className="rounded-3xl p-5 sm:p-6">
        <p className="text-muted-foreground text-sm">Loading secure payment…</p>
      </Card>
    );
  }

  return (
    <Card className="rounded-3xl p-5 shadow-xl shadow-black/10 sm:p-6">
      <Elements stripe={stripePromise} options={{ clientSecret }}>
        <MandateFields paymentId={paymentId} onSaved={onSaved} />
      </Elements>
    </Card>
  );
}

function MandateFields({
  paymentId,
  onSaved,
}: {
  paymentId: string;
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
        We&apos;ll only take our flat {formatGBP(QUIBO_FEE_AMOUNT / 100)} fee
        when your return is filed. Nothing is charged now.
      </p>

      <div className="mt-4">
        <PaymentElement />
      </div>

      {/* Mandate authorisation — required to charge a saved card off-session. */}
      <p className="text-muted-foreground mt-4 text-xs leading-snug">
        By saving your card, you authorise Quibo to charge the flat fee of{" "}
        {formatGBP(QUIBO_FEE_AMOUNT / 100)} to this card when your tax return is
        filed. This is a one-off charge — no subscription, and nothing is taken
        until filing.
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
        </span>{" "}
        — {QUIBO_STATEMENT_DESCRIPTOR_PREFIX} is the payment account Quibo bills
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
