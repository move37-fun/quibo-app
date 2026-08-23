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
  feeToChargePence,
  isBillingEligible,
  QUIBO_FEE_CURRENCY,
} from "@/config/billing";
import { resolveCohortForLead } from "@/lib/billing/cohort";
import { getPaymentStore } from "@/lib/billing/store";
import {
  createCustomer,
  createSetupIntentForCustomer,
} from "@/lib/billing/stripe-transport";
import { readEnv } from "@/lib/env";
import { getStripe } from "@/lib/stripe/server";

export interface CreateMandateInput {
  /**
   * Captured lead this mandate belongs to. REQUIRED — the cohort is read from this
   * lead, so an unidentified customer has no cohort and cannot be charged. There is
   * deliberately no way for a caller to supply a cohort instead.
   */
  leadId: string;
  /**
   * Signed-in person this mandate belongs to. REQUIRED, unlike the store's
   * optional column: the setup-intent route always has a verified session, and an
   * optional field here would let a future caller silently re-create the
   * one-Stripe-Customer-per-mandate bug this exists to fix.
   */
  profileId: string;
  /** Email to attach to the Stripe Customer (for receipts / dashboard lookup). */
  email?: string;
  /**
   * The claim being made — the estimated refund, in integer pence. REQUIRED: the
   * fee is banded by claim size, so without it there is no price to authorise.
   * Deliberately not optional and with no default, so a missing claim is a refusal
   * rather than a guessed price.
   */
  claimPence: number;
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
      /**
       * The fee this mandate authorises, in pence — resolved from the claim and
       * persisted. Returned so the card form can show the figure it is actually
       * authorising instead of importing a config constant that may not match.
       */
      amountPence: number;
    }
  | { ok: false; error: string };

/**
 * Create the Customer + SetupIntent and persist a mandate record.
 *
 * Double-gated: refuses unless billing is enabled AND the lead's cohort is one of
 * the two chargeable ones — the launch cohort (£10) or the paid cohort (the £49/£99
 * bands). An absent or unrecognised cohort gets no mandate. Returns the SetupIntent
 * client secret + customer id (the return contract), plus our payment id and the
 * publishable key the client needs.
 */
export async function createMandate(
  input: CreateMandateInput,
): Promise<CreateMandateResult> {
  // Resolve the cohort from the LEAD, never from the caller. This is the whole
  // safety property, and it now decides the PRICE as well as eligibility: a
  // request naming the paid cohort for a launch-cohort lead cannot talk itself
  // into the £99 band, because the value used comes out of our own database. Same
  // reasoning as `campaign` and `consentMethod` in lib/leads/store.ts, with money
  // at stake instead of attribution. An unknown lead resolves to null, which the
  // gate refuses.
  // Assigns one on first use, from the served-client count, then never re-decides —
  // see lib/billing/cohort.ts for the policy and why it is write-once.
  const cohort = await resolveCohortForLead(input.leadId);

  // Safety gate — an absent or unrecognised cohort gets no mandate. Passing it
  // also NARROWS `cohort` to `ChargeableCohort`, which is what lets it be handed
  // to `feeToChargePence` below: the type system will not let this function price
  // a claim it has not gated first.
  if (!isBillingEligible(cohort)) {
    return { ok: false, error: "Billing is not enabled for this flow." };
  }

  const stripe = getStripe();
  const publishableKey = readEnv("STRIPE_PUBLISHABLE_KEY");
  if (!stripe || !publishableKey) {
    return { ok: false, error: "Billing is not configured." };
  }

  // Resolve the price ONCE, here, and persist it — this is the figure the subbie
  // authorises, and chargeFilingFee later charges the stored value rather than
  // re-deriving it. The price comes from the RESOLVED cohort (£10 for the launch
  // cohort, the band for the paid one), so a customer's price is fixed the moment
  // they save a card and cannot drift with the served-client count afterwards.
  // Throws on an invalid claim, which the route has already rejected; caught below
  // and reported as a client-safe refusal.
  let amountPence: number;
  try {
    amountPence = feeToChargePence(cohort, input.claimPence);
  } catch {
    return { ok: false, error: "Could not price this claim." };
  }

  try {
    // The Stripe calls themselves live in ./stripe-transport (ungated, so the
    // probe can exercise them); this function keeps the gate, the persistence and
    // the client-safe error contract.
    const store = getPaymentStore();

    // Reuse this PERSON's existing Stripe Customer. Keyed on the profile, not the
    // lead: one human can hold several leads across tax years, and a Customer per
    // mandate accumulates duplicates in Stripe for the same person.
    //
    // A null here means either "no Customer yet" or "the lookup failed", and both
    // resolve the same way — mint one. See PaymentStore.customerForProfile for why
    // that is the deliberate direction.
    const existingCustomerId = await store.customerForProfile(input.profileId);
    const customerId =
      existingCustomerId ??
      (await createCustomer(stripe, {
        email: input.email,
        leadId: input.leadId,
        profileId: input.profileId,
        cohort,
      }));

    const { setupIntentId, clientSecret } = await createSetupIntentForCustomer(
      stripe,
      {
        customerId,
        leadId: input.leadId,
        profileId: input.profileId,
      },
    );

    if (!clientSecret) {
      return { ok: false, error: "Could not start payment setup." };
    }

    const saved = await store.createMandate({
      leadId: input.leadId,
      profileId: input.profileId,
      // The RESOLVED cohort, so chargeFilingFee later re-checks the same value this
      // mandate was created under rather than anything a caller supplies.
      cohort,
      stripeCustomerId: customerId,
      stripeSetupIntentId: setupIntentId,
      amountPence,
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
      amountPence,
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
