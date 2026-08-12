/**
 * Mandate helper — save a card off-session (SetupIntent + Customer).
 *
 * "Signup/checkout" step of the paid (test-2) flow: create a Stripe Customer and
 * a SetupIntent so the subbie's card is saved with their agreement (a mandate),
 * to be charged off-session later at filing (see lib/billing/charge.ts). No money
 * moves here.
 *
 * Server-only (imports the secret-keyed Stripe client). Stores only Stripe id
 * references via the PaymentStore — never raw card data. The Stripe calls live in
 * ./stripe-transport, which is deliberately ungated so a probe can exercise them;
 * the gate and the persistence stay here.
 */

import "server-only";
import {
  isBillingEligible,
  QUIBO_FEE_AMOUNT,
  QUIBO_FEE_CURRENCY,
} from "@/config/billing";
import { getPaymentStore } from "@/lib/billing/store";
import { createCustomerAndSetupIntent } from "@/lib/billing/stripe-transport";
import { readEnv } from "@/lib/env";
import { getStripe } from "@/lib/stripe/server";

export interface CreateMandateInput {
  /** Captured lead this mandate belongs to. */
  leadId?: string;
  /** Cohort tag — must be the paid cohort or the mandate is refused. */
  cohort: string;
  /** Email to attach to the Stripe Customer (for receipts / dashboard lookup). */
  email?: string;
}

export type CreateMandateResult =
  | {
      ok: true;
      /** SetupIntent client secret — the client uses this with Stripe.js. */
      clientSecret: string;
      /** Stripe Customer id (cus_…). */
      customerId: string;
      /** Our payment record id — pass this to the charge helper later. */
      paymentId: string;
      /** Publishable key so the client can initialise Stripe.js. */
      publishableKey: string;
    }
  | { ok: false; error: string };

/**
 * Create the Customer + SetupIntent and persist a mandate record.
 *
 * Double-gated: refuses unless billing is enabled AND the cohort is the paid
 * cohort (the free First-20 can never create a mandate). Returns the SetupIntent
 * client secret + customer id (the return contract), plus our payment id and the
 * publishable key the client needs.
 */
export async function createMandate(
  input: CreateMandateInput,
): Promise<CreateMandateResult> {
  // Safety gate — First-20 and any non-paid cohort never get a mandate.
  if (!isBillingEligible(input.cohort)) {
    return { ok: false, error: "Billing is not enabled for this flow." };
  }

  const stripe = getStripe();
  const publishableKey = readEnv("STRIPE_PUBLISHABLE_KEY");
  if (!stripe || !publishableKey) {
    return { ok: false, error: "Billing is not configured." };
  }

  try {
    // The Stripe calls themselves live in ./stripe-transport (ungated, so the
    // probe can exercise them); this function keeps the gate, the persistence and
    // the client-safe error contract.
    const { customerId, setupIntentId, clientSecret } =
      await createCustomerAndSetupIntent(stripe, {
        email: input.email,
        leadId: input.leadId,
        cohort: input.cohort,
      });

    if (!clientSecret) {
      return { ok: false, error: "Could not start payment setup." };
    }

    const saved = await getPaymentStore().createMandate({
      leadId: input.leadId,
      cohort: input.cohort,
      stripeCustomerId: customerId,
      stripeSetupIntentId: setupIntentId,
      amountPence: QUIBO_FEE_AMOUNT,
      currency: QUIBO_FEE_CURRENCY,
    });
    if (!saved.ok || !saved.id) {
      return {
        ok: false,
        error: saved.error ?? "Could not save payment setup.",
      };
    }

    return {
      ok: true,
      clientSecret,
      customerId,
      paymentId: saved.id,
      publishableKey,
    };
  } catch (err) {
    // Do not leak Stripe internals to the client; log server-side.
    console.error(
      "[billing] createMandate failed",
      err instanceof Error ? err.message : String(err),
    );
    return {
      ok: false,
      error: "Could not start payment setup. Please try again.",
    };
  }
}
