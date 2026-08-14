import type Stripe from "stripe";
import { describe, expect, it, vi } from "vitest";

import {
  createCustomerAndSetupIntent,
  createOffSessionPaymentIntent,
  resolveSetupIntentPaymentMethod,
} from "./stripe-transport";

/**
 * Minimal Stripe stub. The transport takes the client as an argument and never
 * calls getStripe(), which is exactly what lets these tests — and
 * scripts/stripe-test-probe.mts — exercise the shipping code without a secret.
 */
function stubStripe(overrides: Record<string, unknown> = {}) {
  return {
    customers: { create: vi.fn().mockResolvedValue({ id: "cus_1" }) },
    setupIntents: {
      create: vi
        .fn()
        .mockResolvedValue({ id: "seti_1", client_secret: "seti_1_secret" }),
      retrieve: vi.fn(),
    },
    paymentIntents: {
      create: vi.fn().mockResolvedValue({ id: "pi_1", status: "succeeded" }),
    },
    ...overrides,
  };
}

describe("createCustomerAndSetupIntent", () => {
  it("creates the Customer with our back-reference metadata and no card data", async () => {
    const stripe = stubStripe();
    await createCustomerAndSetupIntent(stripe as unknown as Stripe, {
      email: "subbie@example.com",
      leadId: "lead_1",
      cohort: "test-2",
    });
    expect(stripe.customers.create).toHaveBeenCalledWith({
      email: "subbie@example.com",
      metadata: { leadId: "lead_1", cohort: "test-2" },
    });
  });

  // usage: off_session is what authenticates the card up front, so the later
  // merchant-initiated charge doesn't need the subbie back online.
  it("creates the SetupIntent for off-session use against that Customer", async () => {
    const stripe = stubStripe();
    const result = await createCustomerAndSetupIntent(
      stripe as unknown as Stripe,
      { leadId: "lead_1", cohort: "test-2" },
    );
    expect(stripe.setupIntents.create).toHaveBeenCalledWith({
      customer: "cus_1",
      usage: "off_session",
      automatic_payment_methods: { enabled: true, allow_redirects: "never" },
      metadata: { leadId: "lead_1" },
    });
    expect(result).toEqual({
      customerId: "cus_1",
      setupIntentId: "seti_1",
      clientSecret: "seti_1_secret",
    });
  });

  // Regression: with Stripe's default allow_redirects "always", the SetupIntent
  // offers redirect-based methods (Klarna, Bancontact, Revolut Pay…). Confirming
  // one then demands a `return_url` that CardMandateForm does not pass, so the
  // mandate fails outright — and a saved redirect method could not be charged
  // off-session later anyway, which is the entire premise of this flow.
  // scripts/stripe-test-probe.mts caught this against a real sandbox.
  it("forbids redirect-based payment methods, so the saved method is chargeable off-session", async () => {
    const stripe = stubStripe();
    await createCustomerAndSetupIntent(stripe as unknown as Stripe, {
      cohort: "test-2",
    });
    const [params] = stripe.setupIntents.create.mock.calls[0];
    expect(params.automatic_payment_methods.allow_redirects).toBe("never");
  });

  it("passes an empty leadId rather than undefined — Stripe metadata rejects undefined", async () => {
    const stripe = stubStripe();
    await createCustomerAndSetupIntent(stripe as unknown as Stripe, {
      cohort: "test-2",
    });
    const [customerParams] = stripe.customers.create.mock.calls[0];
    expect(customerParams.metadata.leadId).toBe("");
  });
});

describe("resolveSetupIntentPaymentMethod", () => {
  it("reads the payment method id off a confirmed SetupIntent", async () => {
    const stripe = stubStripe();
    stripe.setupIntents.retrieve.mockResolvedValue({ payment_method: "pm_1" });
    await expect(
      resolveSetupIntentPaymentMethod(stripe as unknown as Stripe, "seti_1"),
    ).resolves.toBe("pm_1");
  });

  // Stripe returns either an id or an expanded object depending on the request.
  it("unwraps an expanded payment-method object", async () => {
    const stripe = stubStripe();
    stripe.setupIntents.retrieve.mockResolvedValue({
      payment_method: { id: "pm_2" },
    });
    await expect(
      resolveSetupIntentPaymentMethod(stripe as unknown as Stripe, "seti_1"),
    ).resolves.toBe("pm_2");
  });

  it("returns null when the SetupIntent carries no payment method", async () => {
    const stripe = stubStripe();
    stripe.setupIntents.retrieve.mockResolvedValue({ payment_method: null });
    await expect(
      resolveSetupIntentPaymentMethod(stripe as unknown as Stripe, "seti_1"),
    ).resolves.toBeNull();
  });
});

describe("createOffSessionPaymentIntent", () => {
  it("charges the saved card off-session with a stable idempotency key", async () => {
    const stripe = stubStripe();
    await createOffSessionPaymentIntent(stripe as unknown as Stripe, {
      customerId: "cus_1",
      paymentMethodId: "pm_1",
      amountPence: 9900,
      currency: "gbp",
      idempotencyKey: "filing-fee-pay_1",
      metadata: { paymentId: "pay_1", leadId: "lead_1" },
    });
    const [params, options] = stripe.paymentIntents.create.mock.calls[0];
    expect(params.amount).toBe(9900);
    expect(params.currency).toBe("gbp");
    expect(params.customer).toBe("cus_1");
    expect(params.payment_method).toBe("pm_1");
    expect(params.off_session).toBe(true);
    expect(params.confirm).toBe(true);
    expect(options).toEqual({ idempotencyKey: "filing-fee-pay_1" });
  });

  // The Stripe account is shared with other products, so its account-wide
  // descriptor is not ours to change. The suffix is the only way "QUIBO" reaches
  // the subbie's statement line, and it belongs here rather than at the call site
  // so no future caller can forget it.
  it("always sends the statement descriptor suffix", async () => {
    const stripe = stubStripe();
    await createOffSessionPaymentIntent(stripe as unknown as Stripe, {
      customerId: "cus_1",
      paymentMethodId: "pm_1",
      amountPence: 1000,
      currency: "gbp",
      idempotencyKey: "filing-fee-pay_2",
      metadata: {},
    });
    const [params] = stripe.paymentIntents.create.mock.calls[0];
    expect(params.statement_descriptor_suffix).toBe("QUIBO");
  });
});
