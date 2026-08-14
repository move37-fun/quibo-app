/**
 * Stripe network layer for billing — the actual Stripe calls, with no gate and no
 * environment access.
 *
 * Split out of ./mandate.ts and ./charge.ts (both `server-only`, both gated by
 * `isBillingEligible` on their first line) so the request construction can be
 * exercised outside a Next/Cloudflare context — by unit tests with a stubbed
 * client, and by scripts/stripe-test-probe.mts, so what the probe proves is the
 * shipping code path and not a copy of it. Mirrors lib/bank-feed/plaid-transport.ts,
 * which exists for exactly this reason.
 *
 * Deliberately NOT `server-only`: that import is what stops the probe importing it.
 * Safe because the Stripe client arrives as an argument — this module never calls
 * getStripe(), so it never reads or holds the secret key.
 *
 * WHAT STAYS WITH THE CALLERS, and must not migrate here:
 *  - the `isBillingEligible` gate (BILLING_ENABLED AND the paid cohort),
 *  - every PaymentStore write,
 *  - the StripeCardError → { status: "failed" } mapping.
 * These functions throw; the callers own the gate, the persistence and the
 * error contract.
 */

import type Stripe from "stripe";
import { QUIBO_STATEMENT_DESCRIPTOR_SUFFIX } from "@/config/billing";

export interface CustomerAndSetupIntentInput {
  /** Attached to the Stripe Customer for receipts / dashboard lookup. */
  email?: string;
  /** Our lead id, carried as metadata so a Stripe object points back at us. */
  leadId?: string;
  /** Cohort tag, carried as metadata. The eligibility check happens upstream. */
  cohort: string;
}

export interface CustomerAndSetupIntent {
  customerId: string;
  setupIntentId: string;
  /** Null if Stripe returned none — the caller treats that as a failure. */
  clientSecret: string | null;
}

/**
 * Create the Stripe Customer and an off-session SetupIntent against it.
 *
 * `usage: "off_session"` authenticates the card up front so the later
 * merchant-initiated charge doesn't need the customer back online. Metadata
 * carries only our own ids — never card data, never refund figures.
 */
export async function createCustomerAndSetupIntent(
  stripe: Stripe,
  input: CustomerAndSetupIntentInput,
): Promise<CustomerAndSetupIntent> {
  const customer = await stripe.customers.create({
    email: input.email,
    // Empty string rather than undefined: Stripe metadata values must be strings.
    metadata: {
      leadId: input.leadId ?? "",
      cohort: input.cohort,
    },
  });

  const setupIntent = await stripe.setupIntents.create({
    customer: customer.id,
    usage: "off_session",
    // allow_redirects: "never" is load-bearing, not a default worth tidying.
    // Stripe's default is "always", which offers redirect-based methods (Klarna,
    // Bancontact, Revolut Pay…). Two things then break: confirming requires a
    // `return_url` that CardMandateForm does not pass, so the mandate fails
    // outright; and a subbie could save a method that cannot be charged
    // off-session later, which is the whole premise of this flow. "never" keeps
    // cards and the card-backed wallets (Link, Apple Pay, Google Pay), all of
    // which a later off-session PaymentIntent can charge. Found by
    // scripts/stripe-test-probe.mts.
    automatic_payment_methods: { enabled: true, allow_redirects: "never" },
    metadata: { leadId: input.leadId ?? "" },
  });

  return {
    customerId: customer.id,
    setupIntentId: setupIntent.id,
    clientSecret: setupIntent.client_secret,
  };
}

/**
 * Read the saved payment method off a SetupIntent the client has confirmed.
 *
 * This is what keeps the webhook minimal (`payment_intent.*` only) — we learn the
 * payment method by reading it back here rather than by subscribing to
 * `setup_intent.*` events. Returns null when the SetupIntent carries none.
 */
export async function resolveSetupIntentPaymentMethod(
  stripe: Stripe,
  setupIntentId: string,
): Promise<string | null> {
  const setupIntent = await stripe.setupIntents.retrieve(setupIntentId);
  const pm = setupIntent.payment_method;
  // Stripe returns either the id or an expanded object, depending on the request.
  return typeof pm === "string" ? pm : (pm?.id ?? null);
}

export interface OffSessionChargeInput {
  customerId: string;
  paymentMethodId: string;
  /** Integer pence. The caller decides the figure; this layer never prices. */
  amountPence: number;
  currency: string;
  /** Stable per intended charge, so a retry cannot create a second one. */
  idempotencyKey: string;
  metadata: Record<string, string>;
}

/**
 * Charge a saved card off-session, confirming immediately.
 *
 * Throws on a declined card (Stripe raises StripeCardError / HTTP 402) — mapping
 * that to a status is the caller's job, see chargeFilingFee.
 */
export async function createOffSessionPaymentIntent(
  stripe: Stripe,
  input: OffSessionChargeInput,
): Promise<Stripe.PaymentIntent> {
  return await stripe.paymentIntents.create(
    {
      amount: input.amountPence,
      currency: input.currency,
      customer: input.customerId,
      payment_method: input.paymentMethodId,
      // off_session + confirm: charge the saved card now, customer not present.
      off_session: true,
      confirm: true,
      // Shared Stripe account: the account-wide descriptor belongs to another
      // product, so this suffix is the only way "QUIBO" reaches the statement.
      // Applied here, not at the call site, so no caller can omit it.
      statement_descriptor_suffix: QUIBO_STATEMENT_DESCRIPTOR_SUFFIX,
      metadata: input.metadata,
    },
    { idempotencyKey: input.idempotencyKey },
  );
}
