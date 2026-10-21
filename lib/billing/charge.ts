/**
 * Charge helper — take the flat filing fee off-session.
 *
 * Called at the file/done step of the paid (test-2) flow: charge the previously
 * saved card (see lib/billing/mandate.ts) via an off-session PaymentIntent, for the
 * amount authorised at mandate time and stored on the payment row — NOT for a
 * figure re-derived from config here. One-off only.
 *
 * Contract (important):
 *  - Double-gated: `isBillingEligible(cohort)` must pass (BILLING_ENABLED AND a
 *    chargeable cohort). New mandates cost £99; historical rows retain their amount.
 *    An absent or unrecognised cohort can never be charged.
 *  - Idempotent: uses a stable idempotency key (`filing-fee-<paymentId>`) so a
 *    retry can't double-charge.
 *  - NEVER throws on a declined card — a decline returns { status: "failed" } for
 *    the caller to handle.
 *
 * Server-only (imports the secret-keyed Stripe client). The Stripe calls live in
 * ./stripe-transport, which is deliberately ungated so a probe can exercise them;
 * the gate, the store writes and the decline mapping above stay here.
 */

import "server-only";
import Stripe from "stripe";
import { isBillingEligible, QUIBO_FEE_CURRENCY } from "@/config/billing";
import { getPaymentStore } from "@/lib/billing/store";
import {
  createOffSessionPaymentIntent,
  resolveSetupIntentPaymentMethod,
} from "@/lib/billing/stripe-transport";
import { getStripe } from "@/lib/stripe/server";

export interface ChargeInput {
  /** Our payment record id from createMandate(). */
  paymentId: string;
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
  const stripe = getStripe();
  if (!stripe) {
    return { status: "skipped" };
  }

  const store = getPaymentStore();
  const record = await store.get(input.paymentId);
  if (!record) {
    return { status: "failed" };
  }

  // Safety gate on the cohort STORED against this payment — the one resolved from
  // the lead when the mandate was created, not anything the caller passes. So the
  // charge is checked against the same value the customer's mandate was created
  // under, and no request can talk an unpriced cohort onto the charge path. The
  // AMOUNT likewise comes off the record below, so the price the customer
  // authorised is the price charged even if config has moved since.
  if (!isBillingEligible(record.cohort)) {
    return { status: "skipped" };
  }

  // Already charged, or a charge already in flight. INDEPENDENT of the
  // one-authorisation guard in POST /api/dashboard/authorize on purpose: that
  // one reads `return_authorizations`, and its store cannot tell "no row" from
  // "read failed", so it fails open during an outage. This check reads the
  // payment row we are about to charge, so it holds even then — and money is
  // the one thing that must not depend on a second table being readable.
  //
  // `failed` is deliberately NOT refused: a declined card is a legitimate retry,
  // and the authorisation it belongs to is already recorded. Only money that
  // exists or is pending blocks another attempt.
  const resumable =
    record.status === "charge_pending" &&
    !record.stripePaymentIntentId &&
    !!record.updatedAt &&
    Date.now() - Date.parse(record.updatedAt) < 23 * 60 * 60 * 1000;
  if (
    record.status === "succeeded" ||
    (record.status === "charge_pending" && !resumable)
  ) {
    return { status: "skipped" };
  }

  // Resolve the saved payment method: prefer the stored id; otherwise read it
  // back from the SetupIntent (which the client confirmed) and persist it. This
  // keeps the webhook minimal (payment_intent.* only) — we don't need a
  // setup_intent webhook to learn the payment method.
  let paymentMethodId = record.stripePaymentMethodId;
  if (!paymentMethodId && record.stripeSetupIntentId) {
    try {
      paymentMethodId = await resolveSetupIntentPaymentMethod(
        stripe,
        record.stripeSetupIntentId,
      );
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

  // Charge the amount the subbie AUTHORISED at mandate time, persisted on the
  // payment row — never the current config value. Historical purchases retain
  // their agreed price, and any later edit to
  // the config would silently re-price mandates already signed. An unpriced
  // mandate is a broken record: fail rather than fall back to a default.
  const amountPence = record.amountPence;
  if (amountPence === null || amountPence <= 0) {
    console.error(
      "[billing] refusing to charge payment with no authorised amount",
      record.id,
    );
    return { status: "failed" };
  }

  if (!(await store.claimCharge(record.id))) return { status: "skipped" };

  try {
    const intent = await createOffSessionPaymentIntent(stripe, {
      amountPence,
      // Currency, unlike the amount, is GBP-only by config and not a per-mandate
      // negotiation, so defaulting a null column here cannot mis-price anyone.
      currency: record.currency ?? QUIBO_FEE_CURRENCY,
      customerId: record.stripeCustomerId,
      paymentMethodId,
      metadata: { paymentId: record.id, leadId: record.leadId ?? "" },
      // Stable per intended charge → a retry returns the same PaymentIntent
      // instead of creating a second one.
      idempotencyKey: `filing-fee-${record.id}`,
    });

    await store.recordChargeAttempt(record.id, intent.id);

    if (intent.status === "succeeded") {
      // Confirm synchronously too; the webhook is the authoritative backstop.
      const saved = await store.updateChargeStatus(intent.id, "succeeded");
      // Stripe may have taken the fee even if our status write failed. Keep the
      // UI pending until the webhook records it, so a reload cannot undo a
      // payment confirmation that was shown only in client memory.
      if (!saved.ok) {
        console.error("[billing] successful charge status was not saved");
        return { status: "processing", paymentIntentId: intent.id };
      }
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
      if (!intentId) await store.releaseUnsentCharge(record.id);
      return { status: "failed", paymentIntentId: intentId };
    }
    // A timeout may have reached Stripe. Keep the claim pending to prevent a
    // replacement card taking a second payment while the first settles.
    console.error(
      "[billing] chargeFilingFee failed",
      err instanceof Error ? err.message : String(err),
    );
    return { status: "processing" };
  }
}
