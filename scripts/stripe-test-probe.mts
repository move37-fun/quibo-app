/**
 * Prove the Quibo billing rail end-to-end against a Stripe SANDBOX.
 *
 * Runs the whole saved-card flow the way the app will: create a Customer +
 * off-session SetupIntent → confirm it with a test card → read the saved payment
 * method back off the SetupIntent → charge it off-session → replay the charge with
 * the same idempotency key → prove a declined card raises rather than silently
 * succeeding. It imports the shipping module (lib/billing/stripe-transport), so a
 * pass proves the real request construction and not a copy of it.
 *
 * It deliberately does NOT go through lib/billing/mandate.ts or charge.ts, because
 * both are gated by `isBillingEligible` (BILLING_ENABLED AND the paid cohort) and
 * BILLING_ENABLED must stay false. Proving the plumbing is not the same as
 * switching billing on, and this script must not be able to do the latter.
 *
 * ── THE THINGS THIS PROBE EXISTS TO SETTLE ────────────────────────────────────
 * Each is an assumption the billing design rests on that only a real API call can
 * confirm — every one of them is asserted against a mock today:
 *
 *   1. Does Stripe honour our idempotency key? `filing-fee-<paymentId>` is the
 *      only thing standing between a retry and charging a subbie twice. A mock
 *      cannot prove Stripe respects it; this replays the identical call and
 *      requires the SAME PaymentIntent id back.
 *   2. Can we read the payment method off a confirmed SetupIntent? The webhook is
 *      deliberately minimal (payment_intent.* only) because charge.ts resolves the
 *      method this way instead. If that read fails, no off-session charge is
 *      possible at all.
 *   3. Does an off-session confirm actually succeed on a card saved earlier, or
 *      does Stripe demand authentication? This is the difference between billing
 *      working and every charge needing the customer back online.
 *   4. Does a declined card raise StripeCardError, the type charge.ts maps to
 *      { status: "failed" }? If Stripe raises something else, a decline would
 *      escape as a 500 instead of a handled outcome.
 *
 * ── WHAT IT CANNOT SETTLE ─────────────────────────────────────────────────────
 * The statement descriptor a real customer sees. That is an account-wide setting,
 * and this sandbox is a DIFFERENT account from the live one: the sandbox reads
 * "QUIBO" while live Allen Living reads "MOVE37". The probe reports the composed
 * descriptor for information, but it says nothing about production — the
 * "MOVE37 QUIBO" line in components/billing/CardMandateForm.tsx can only be
 * verified against the live account. Do not treat a pass here as confirming it.
 *
 * Prerequisites:
 *   1. STRIPE_SECRET_KEY in .dev.vars, a sk_test_ key. The probe REFUSES to run
 *      with a live key — it creates and charges real objects.
 *   2. Run from the repository root (the .dev.vars path is relative). In a git
 *      worktree, copy .dev.vars in first: it is git-ignored and does not follow.
 *
 * Usage: npm run probe:stripe
 * Exit 0 prints "STRIPE RAIL: PROVEN"; any failure exits non-zero.
 */

import { existsSync, readFileSync } from "node:fs";
import Stripe from "stripe";
import {
  createCustomer,
  createOffSessionPaymentIntent,
  createSetupIntentForCustomer,
  resolveSetupIntentPaymentMethod,
} from "@/lib/billing/stripe-transport";
import { STRIPE_API_VERSION } from "@/lib/stripe/api-version";

/**
 * The amount to charge, in pence. Deliberately £1 and NOT QUIBO_FEE_AMOUNT: this
 * proves the mechanism, and a probe should not rehearse the real price.
 */
const PROBE_AMOUNT_PENCE = 100;

// The API version is now IMPORTED, not hand-copied (see the import above). It used
// to be duplicated here because lib/stripe/server.ts is `server-only` and throws
// outside a Next/React context — the same reason plaid-sandbox-probe.mts duplicates
// its .dev.vars parser. Sharing matters more here than there: this probe is the
// evidence the billing rail works, and a probe on a different API version to
// production silently proves nothing about production.

/** Test payment method that saves and charges cleanly. */
const PM_SUCCESS = "pm_card_visa";
/**
 * Test payment method that ATTACHES fine and then declines when charged — the
 * shape that matters here, because the decline has to happen off-session, long
 * after the subbie has gone. Note pm_card_chargeDeclinedInsufficientFunds is the
 * wrong token for this: it declines during SetupIntent confirmation, so the
 * mandate never saves and the charge path is never reached.
 */
const PM_DECLINE = "pm_card_chargeCustomerFail";

/**
 * Load .dev.vars into process.env without overriding anything already set. Same
 * parser as scripts/plaid-sandbox-probe.mts (kept in sync by hand; it is a dozen
 * lines and sharing it would cost more than it saves). Commented lines do not
 * match the key pattern, so they are ignored.
 */
function loadDevVars(): void {
  const path = ".dev.vars";
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let val = m[2].trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[m[1]]) process.env[m[1]] = val;
  }
}

function step(n: number, message: string): void {
  console.log(`\n[${n}] ${message}`);
}

function ok(message: string): void {
  console.log(`    ✓ ${message}`);
}

function fail(message: string): never {
  console.error(`\n✗ ${message}`);
  console.error("\nSTRIPE RAIL: NOT PROVEN");
  process.exit(1);
}

async function main(): Promise<void> {
  loadDevVars();

  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    fail(
      "STRIPE_SECRET_KEY is not set (looked in the environment and .dev.vars).",
    );
  }
  // Hard refusal, not a warning: this script creates and charges real objects.
  if (!key.startsWith("sk_test_")) {
    fail(
      `STRIPE_SECRET_KEY is not a test key (starts "${key.slice(0, 8)}"). ` +
        "This probe creates and charges real objects and must never run live.",
    );
  }

  const stripe = new Stripe(key, {
    apiVersion: STRIPE_API_VERSION,
    httpClient: Stripe.createFetchHttpClient(),
  });

  // ── 1. Mandate: Customer + off-session SetupIntent ────────────────────────
  // Two calls now, not one — createCustomerAndSetupIntent was split so
  // createMandate can skip the Customer half when reusing one. The probe
  // exercises both, in the order the real caller does.
  step(
    1,
    "createCustomer + createSetupIntentForCustomer (the mandate the subbie agrees to)",
  );
  const probeCustomerId = await createCustomer(stripe, {
    email: "probe@quibo.co.uk",
    leadId: "probe-lead",
    cohort: "test-2",
  });
  const mandate = {
    customerId: probeCustomerId,
    ...(await createSetupIntentForCustomer(stripe, {
      customerId: probeCustomerId,
      leadId: "probe-lead",
    })),
  };
  if (!mandate.clientSecret) {
    fail(
      "SetupIntent came back with no client_secret — the browser could not confirm it.",
    );
  }
  ok(`customer ${mandate.customerId}, setup intent ${mandate.setupIntentId}`);

  // Belt and braces over the sk_test_ check: assert against what Stripe actually
  // created, so no combination of key and account can have us charging for real.
  const created = await stripe.setupIntents.retrieve(mandate.setupIntentId);
  if (created.livemode) {
    fail(
      "Stripe reports livemode: true. Refusing to continue — this must be a sandbox.",
    );
  }
  ok("livemode false — confirmed sandbox");

  // ── 2. Confirm the card, standing in for Stripe.js in the browser ─────────
  step(2, `confirm the SetupIntent with ${PM_SUCCESS}`);
  const confirmed = await stripe.setupIntents.confirm(mandate.setupIntentId, {
    payment_method: PM_SUCCESS,
  });
  if (confirmed.status !== "succeeded") {
    fail(`SetupIntent status is "${confirmed.status}", expected "succeeded".`);
  }
  ok(`status ${confirmed.status}`);

  // ── 3. Read the saved method back (why we need no setup_intent webhook) ───
  step(3, "resolveSetupIntentPaymentMethod");
  const paymentMethodId = await resolveSetupIntentPaymentMethod(
    stripe,
    mandate.setupIntentId,
  );
  if (!paymentMethodId) {
    fail("Could not read the payment method off the confirmed SetupIntent.");
  }
  ok(`payment method ${paymentMethodId}`);

  // ── 4. The charge itself, off-session ─────────────────────────────────────
  step(4, `createOffSessionPaymentIntent for ${PROBE_AMOUNT_PENCE}p`);
  const idempotencyKey = `probe-filing-fee-${mandate.customerId}`;
  const intent = await createOffSessionPaymentIntent(stripe, {
    customerId: mandate.customerId,
    paymentMethodId,
    amountPence: PROBE_AMOUNT_PENCE,
    currency: "gbp",
    idempotencyKey,
    metadata: { probe: "true" },
  });
  if (intent.status !== "succeeded") {
    fail(`PaymentIntent status is "${intent.status}", expected "succeeded".`);
  }
  ok(`${intent.id} → ${intent.status}`);

  // ── 5. THE assertion: replay must not double-charge ───────────────────────
  step(5, "replay the identical call with the same idempotency key");
  const replay = await createOffSessionPaymentIntent(stripe, {
    customerId: mandate.customerId,
    paymentMethodId,
    amountPence: PROBE_AMOUNT_PENCE,
    currency: "gbp",
    idempotencyKey,
    metadata: { probe: "true" },
  });
  if (replay.id !== intent.id) {
    fail(
      `Idempotency is NOT honoured: replay created ${replay.id}, a SECOND charge ` +
        `alongside ${intent.id}. A retry would double-charge a subbie.`,
    );
  }
  ok(`same PaymentIntent ${replay.id} — no second charge`);

  // ── 6. Descriptor, for information only (see the header) ──────────────────
  step(6, "read the composed statement descriptor (sandbox, NOT production)");
  const withCharge = await stripe.paymentIntents.retrieve(intent.id, {
    expand: ["latest_charge"],
  });
  const charge = withCharge.latest_charge as Stripe.Charge | null;
  console.log(
    `    sandbox shows: ${charge?.calculated_statement_descriptor ?? "(none)"}`,
  );
  console.log(
    "    this is the SANDBOX account's descriptor and says nothing about live —\n" +
      "    the MOVE37 QUIBO line must be verified against Allen Living.",
  );

  // ── 7. A decline must raise the type charge.ts knows how to map ───────────
  step(7, `prove a declined card raises StripeCardError (${PM_DECLINE})`);
  const declineCustomerId = await createCustomer(stripe, {
    email: "probe-decline@quibo.co.uk",
    cohort: "test-2",
  });
  const declineMandate = {
    customerId: declineCustomerId,
    ...(await createSetupIntentForCustomer(stripe, {
      customerId: declineCustomerId,
    })),
  };
  await stripe.setupIntents.confirm(declineMandate.setupIntentId, {
    payment_method: PM_DECLINE,
  });
  const declinePm = await resolveSetupIntentPaymentMethod(
    stripe,
    declineMandate.setupIntentId,
  );
  if (!declinePm) fail("Decline pass: no payment method saved.");

  let raised: unknown;
  try {
    await createOffSessionPaymentIntent(stripe, {
      customerId: declineMandate.customerId,
      paymentMethodId: declinePm,
      amountPence: PROBE_AMOUNT_PENCE,
      currency: "gbp",
      idempotencyKey: `probe-decline-${declineMandate.customerId}`,
      metadata: { probe: "true" },
    });
  } catch (err) {
    raised = err;
  }
  if (!raised) {
    fail(
      "A card that should decline succeeded — the decline path is untested.",
    );
  }
  if (!(raised instanceof Stripe.errors.StripeCardError)) {
    fail(
      `A decline raised ${(raised as Error).constructor.name}, not StripeCardError. ` +
        "chargeFilingFee only maps StripeCardError, so this would escape as a 500.",
    );
  }
  ok(
    `StripeCardError, code "${raised.code}" — chargeFilingFee maps this to failed`,
  );

  // ── 8. Leave the sandbox as we found it ───────────────────────────────────
  step(8, "clean up (refund, detach, delete)");
  await stripe.refunds.create({ payment_intent: intent.id });
  await stripe.paymentMethods.detach(paymentMethodId);
  await stripe.customers.del(mandate.customerId);
  await stripe.customers.del(declineMandate.customerId);
  ok("refunded and removed");

  console.log("\nSTRIPE RAIL: PROVEN");
}

await main();
