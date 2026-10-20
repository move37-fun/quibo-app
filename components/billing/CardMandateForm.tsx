"use client";

/**
 * Card-mandate form (client island). On Form, the priced submit saves the card
 * and awaits the caller's charge; other callers may save without charging.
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
 * authorisation text → stripe.confirmSetup → onPay to charge, or onSaved for
 * save-only callers. The caller passes the exact confirmed payment record to
 * the server, which verifies ownership before charging.
 */

import {
  Elements,
  PaymentElement,
  useElements,
  useStripe,
} from "@stripe/react-stripe-js";
import type { Stripe, StripeElementsOptions } from "@stripe/stripe-js";
// The default entry point injects Stripe.js at import time, before consent.
import { loadStripe } from "@stripe/stripe-js/pure";
import { LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  QUIBO_STATEMENT_DESCRIPTOR_PREFIX,
  QUIBO_STATEMENT_DESCRIPTOR_SUFFIX,
} from "@/config/billing";
import { formatGBP } from "@/lib/format";
import type { CaseOwnership } from "@/lib/upload/case-ownership";
import { paymentAppearance } from "./payment-appearance";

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
  ownership,
  claimPence,
  onSaved,
  onPay,
}: {
  /**
   * How the caller proves it may save a card against this case: a signed-in
   * customer's `{ kind: "session", leadId }`, or the upload link holder's
   * `{ kind: "token", token }`.
   *
   * ⛔ IT NAMES NO COHORT AND, ON THE TOKEN MEMBER, NO LEAD. The server resolves
   * the lead from whichever proof arrives and reads the cohort off that lead's
   * own row, so the client cannot name the value that decides whether it can be
   * charged or at what price.
   */
  ownership: CaseOwnership;
  /**
   * The claim being made — estimated refund, in integer pence.
   *
   * ⚠️ WIRE COMPATIBILITY ONLY SINCE 16 SEP 2026: it is still sent, and the
   * route still validates its shape, but it no longer selects the fee band.
   * `POST /api/billing/setup-intent` derives the basis from the case's own
   * figure server-side, because a body field that picks a price is a body field
   * that can pick the cheaper one.
   */
  claimPence: number;
  /** Called with the payment record id and stored fee once the card is saved. */
  onSaved?: (paymentId: string, amountPence: number) => void;
  /** The priced submit saves the card and awaits the charge in one action. */
  onPay?: (paymentId: string, amountPence: number) => Promise<void>;
}) {
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [design, setDesign] = useState<
    Pick<StripeElementsOptions, "fonts" | "appearance">
  >({});
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const [amountPence, setAmountPence] = useState<number | null>(null);
  const [stripePromise, setStripePromise] =
    useState<Promise<Stripe | null> | null>(null);
  const [error, setError] = useState<string | null>(null);

  /**
   * The request body, serialised ONCE so the effect below depends on a VALUE
   * rather than on an object identity.
   *
   * ⚠️ NOT A MICRO-OPTIMISATION. Every caller builds `ownership` inline, so a
   * fresh object arrives on each render; depending on it directly would re-run
   * the effect every time and mint a new SetupIntent — and a new `payments`
   * row — per render.
   *
   * No cohort: the server resolves it from the lead this proof names. Sending
   * one would be ignored, and offering the field at all invites someone to
   * trust it. NO email either: the server reads the magic-link-verified address
   * off the session, so there is no client-supplied identity here and nothing
   * that could name a different customer's address.
   */
  const requestBody = JSON.stringify({ ownership, claimPence });

  // Mint the SetupIntent on mount and load Stripe.js with the returned key.
  useEffect(() => {
    let canceled = false;
    (async () => {
      try {
        const res = await fetch("/api/billing/setup-intent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: requestBody,
        });
        const data = (await res.json()) as SetupIntentResponse;
        if (canceled) return;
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
        const appearance = await paymentAppearance();
        if (canceled) return;
        setDesign(appearance);
        setClientSecret(data.clientSecret);
        setPaymentId(data.paymentId);
        setAmountPence(data.amountPence);
        setStripePromise(loadStripe(data.publishableKey));
      } catch {
        if (!canceled) setError("Network error. Please try again.");
      }
    })();
    return () => {
      canceled = true;
    };
  }, [requestBody]);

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
    <Card className="rounded-3xl p-5 sm:p-6">
      <Elements stripe={stripePromise} options={{ ...design, clientSecret }}>
        <MandateFields
          paymentId={paymentId}
          amountPence={amountPence}
          onSaved={onSaved}
          onPay={onPay}
        />
      </Elements>
    </Card>
  );
}

function MandateFields({
  paymentId,
  amountPence,
  onSaved,
  onPay,
}: {
  paymentId: string;
  /** The fee the server resolved and stored — the figure actually authorised. */
  amountPence: number;
  onSaved?: (paymentId: string, amountPence: number) => void;
  onPay?: (paymentId: string, amountPence: number) => Promise<void>;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const cardConfirmed = useRef(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!stripe || !elements || inFlight.current) return;
    inFlight.current = true;
    setSubmitting(true);
    setError(null);

    try {
      // Keep the same button busy through Stripe setup and the server charge.
      if (!cardConfirmed.current) {
        const { error: confirmError } = await stripe.confirmSetup({
          elements,
          redirect: "if_required",
        });
        if (confirmError) {
          setError(
            confirmError.message ??
              "Could not save your card. Please try again.",
          );
          return;
        }
        cardConfirmed.current = true;
      }
      if (onPay) await onPay(paymentId, amountPence);
      else onSaved?.(paymentId, amountPence);
    } catch {
      setError("Could not complete payment. Please try again.");
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={onSubmit}>
      <h2 className="text-2xl font-bold">Enter your card details</h2>
      <p className="text-muted-foreground mt-1 text-sm">
        Your one-off fee is {formatGBP(amountPence / 100)}.{" "}
        {onPay
          ? "Enter your card details, then pay to open your filing table."
          : "You'll confirm payment in the next step before we charge your card."}
      </p>

      <div className="mt-4">
        {/* A single-method tabs layout shows the fields without a Card heading.
            Keep Stripe's layout padding so focus rings fit inside the iframe. */}
        <PaymentElement
          options={{
            layout: "tabs",
            terms: { card: "never" },
            paymentMethodOrder: ["card"],
            wallets: { applePay: "never", googlePay: "never", link: "never" },
          }}
        />
      </div>

      <p className="text-muted-foreground mt-4 text-xs leading-snug">
        {onPay
          ? `By clicking Pay, you authorise Quibo to save your card and take a one-off payment of ${formatGBP(amountPence / 100)}. A successful payment unlocks your completed filing table. There is no subscription.`
          : `Saving your card does not take payment. If you continue, you can confirm a one-off charge of ${formatGBP(amountPence / 100)} to this card. We charge when you confirm payment. A successful payment lets you continue to your completed return. There is no subscription.`}{" "}
        {/*
        Statement-line disclosure. Quibo bills through a Stripe account shared
        with other products, whose account-wide descriptor is not ours to change,
        so the charge reads MOVE37 first and QUIBO only as a suffix. Saying so
        here is what stops an unrecognised bank-statement line becoming a
        chargeback — the suffix alone does not. See
        QUIBO_STATEMENT_DESCRIPTOR_SUFFIX in config/billing.ts; do not remove one
        without the other.
      */}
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
        aria-busy={submitting}
        className={ctaClass}
      >
        {submitting && <LoaderCircle aria-hidden className="animate-spin" />}
        {onPay
          ? submitting
            ? `Processing ${formatGBP(amountPence / 100)}…`
            : `Pay ${formatGBP(amountPence / 100)} and open my filing table`
          : submitting
            ? "Saving…"
            : "Continue to payment"}
      </Button>
    </form>
  );
}
