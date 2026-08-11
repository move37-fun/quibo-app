/**
 * Charge helper — take the flat filing fee off-session.
 *
 * Called at the file/done step of the paid (test-2) flow: charge the previously
 * saved card (see lib/billing/mandate.ts) for QUIBO_FEE_AMOUNT via an off-session
 * PaymentIntent. One-off only.
 *
 * Contract (important):
 *  - Double-gated: `isBillingEligible(cohort)` must pass (BILLING_ENABLED AND the
 *    paid cohort) — the free First-20 can never be charged.
 *  - Idempotent: uses a stable idempotency key (`filing-fee-<paymentId>`) so a
 *    retry can't double-charge.
 *  - NEVER throws on a declined card — a decline returns { status: "failed" } for
 *    the caller to handle.
 *
 * Server-only (imports the secret-keyed Stripe client).
 */

import "server-only";
import Stripe from "stripe";
import {
  isBillingEligible,
  QUIBO_FEE_AMOUNT,
  QUIBO_FEE_CURRENCY,
  QUIBO_STATEMENT_DESCRIPTOR_SUFFIX,
} from "@/config/billing";
import { getPaymentStore } from "@/lib/billing/store";
import { getStripe } from "@/lib/stripe/server";

export interface ChargeInput {
  /** Our payment record id from createMandate(). */
  paymentId: string;
  /** Cohort tag — must be the paid cohort or the charge is skipped. */
  cohort: string;
}

export type ChargeStatus = "succeeded" | "processing" | "failed" | "skipped";

export interface ChargeResult {
  status: ChargeStatus;
  /** Present once a PaymentIntent exists (succeeded / processing / failed). */
  paymentIntentId?: string;
}

/**
 * Charge the saved card for the flat fee. Returns a status the caller handles —
 * it never throws on a declined card.
 */
export async function chargeFilingFee(
  input: ChargeInput,
): Promise<ChargeResult> {
  // Safety gate — First-20 and any non-paid cohort are never charged.
  if (!isBillingEligible(input.cohort)) {
    return { status: "skipped" };
  }

  const stripe = getStripe();
  if (!stripe) {
    return { status: "skipped" };
  }

  const store = getPaymentStore();
  const record = await store.get(input.paymentId);
  if (!record) {
    return { status: "failed" };
  }

  // Resolve the saved payment method: prefer the stored id; otherwise read it
  // back from the SetupIntent (which the client confirmed) and persist it. This
  // keeps the webhook minimal (payment_intent.* only) — we don't need a
  // setup_intent webhook to learn the payment method.
  let paymentMethodId = record.stripePaymentMethodId;
  if (!paymentMethodId && record.stripeSetupIntentId) {
    try {
      const setupIntent = await stripe.setupIntents.retrieve(
        record.stripeSetupIntentId,
      );
      const pm = setupIntent.payment_method;
      paymentMethodId = typeof pm === "string" ? pm : (pm?.id ?? null);
      if (paymentMethodId) {
        await store.attachPaymentMethod(record.id, paymentMethodId);
      }
    } catch (err) {
      console.error(
        "[billing] resolve payment method failed",
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  if (!paymentMethodId) {
    return { status: "failed" };
  }

  try {
    const intent = await stripe.paymentIntents.create(
      {
        amount: QUIBO_FEE_AMOUNT,
        currency: QUIBO_FEE_CURRENCY,
        customer: record.stripeCustomerId,
        payment_method: paymentMethodId,
        // off_session + confirm: charge the saved card now, customer not present.
        off_session: true,
        confirm: true,
        // Shared Stripe account: the account-wide descriptor belongs to another
        // product, so this suffix is the only way "QUIBO" reaches the statement.
        statement_descriptor_suffix: QUIBO_STATEMENT_DESCRIPTOR_SUFFIX,
        metadata: { paymentId: record.id, leadId: record.leadId ?? "" },
      },
      // Stable per intended charge → a retry returns the same PaymentIntent
      // instead of creating a second one.
      { idempotencyKey: `filing-fee-${record.id}` },
    );

    await store.recordChargeAttempt(record.id, intent.id);

    if (intent.status === "succeeded") {
      // Confirm synchronously too; the webhook is the authoritative backstop.
      await store.updateChargeStatus(intent.id, "succeeded");
      return { status: "succeeded", paymentIntentId: intent.id };
    }
    // e.g. "processing" — the webhook will finalise it.
    return { status: "processing", paymentIntentId: intent.id };
  } catch (err) {
    // A declined / auth-required card raises a StripeCardError (HTTP 402). Do not
    // throw — record and return a failed status the caller handles.
    if (err instanceof Stripe.errors.StripeCardError) {
      const intentId = err.payment_intent?.id;
      if (intentId) {
        await store.recordChargeAttempt(record.id, intentId);
        await store.updateChargeStatus(
          intentId,
          "failed",
          err.code ?? err.message,
        );
      }
      return { status: "failed", paymentIntentId: intentId };
    }
    // Non-card errors (network, config) — log and report failure without throwing.
    console.error(
      "[billing] chargeFilingFee failed",
      err instanceof Error ? err.message : String(err),
    );
    return { status: "failed" };
  }
}
