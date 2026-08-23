import type Stripe from "stripe";
import { describe, expect, it, vi } from "vitest";

import {
  createCustomer,
  createOffSessionPaymentIntent,
  createSetupIntentForCustomer,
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

describe("createCustomer", () => {
  it("carries our ids as metadata and no card data", async () => {
    const stripe = {
      customers: { create: vi.fn().mockResolvedValue({ id: "cus_1" }) },
    } as unknown as Stripe;

    const id = await createCustomer(stripe, {
      email: "subbie@example.com",
      leadId: "lead-1",
      profileId: "profile-1",
      cohort: "first-20",
    });

    expect(id).toBe("cus_1");
    const [params] = (stripe.customers.create as ReturnType<typeof vi.fn>).mock
      .calls[0];
    expect(params.email).toBe("subbie@example.com");
    expect(params.metadata).toEqual({
      leadId: "lead-1",
      profileId: "profile-1",
      cohort: "first-20",
    });
  });

  it("sends empty strings, not undefined, for absent ids", async () => {
    // Stripe metadata values must be strings; undefined is dropped silently,
    // which would leave a Customer that cannot be traced back to us.
    const stripe = {
      customers: { create: vi.fn().mockResolvedValue({ id: "cus_1" }) },
    } as unknown as Stripe;

    await createCustomer(stripe, { cohort: "first-20" });

    const [params] = (stripe.customers.create as ReturnType<typeof vi.fn>).mock
      .calls[0];
    expect(params.metadata).toEqual({
      leadId: "",
      profileId: "",
      cohort: "first-20",
    });
  });
});

describe("createSetupIntentForCustomer", () => {
  it("pins allow_redirects to never", async () => {
    // LOAD-BEARING, found by scripts/stripe-test-probe.mts. Stripe's default
    // ("always") offers redirect methods that need a return_url CardMandateForm
    // does not pass, and that cannot be charged off-session later.
    const stripe = {
      setupIntents: {
        create: vi
          .fn()
          .mockResolvedValue({ id: "seti_1", client_secret: "seti_1_secret" }),
      },
    } as unknown as Stripe;

    await createSetupIntentForCustomer(stripe, { customerId: "cus_1" });

    const [params] = (stripe.setupIntents.create as ReturnType<typeof vi.fn>)
      .mock.calls[0];
    expect(params.automatic_payment_methods).toEqual({
      enabled: true,
      allow_redirects: "never",
    });
    expect(params.usage).toBe("off_session");
    expect(params.customer).toBe("cus_1");
    // The `?? ""` fallback, pinned on this half too: Stripe metadata values must be
    // strings, and undefined is dropped silently — leaving a SetupIntent that cannot
    // be traced back to us.
    expect(params.metadata).toEqual({ leadId: "", profileId: "" });
  });

  it("returns the id and client secret", async () => {
    const stripe = {
      setupIntents: {
        create: vi
          .fn()
          .mockResolvedValue({ id: "seti_1", client_secret: "seti_1_secret" }),
      },
    } as unknown as Stripe;

    const result = await createSetupIntentForCustomer(stripe, {
      customerId: "cus_1",
    });

    expect(result).toEqual({
      setupIntentId: "seti_1",
      clientSecret: "seti_1_secret",
    });
  });

  it("passes a null client secret through rather than inventing one", async () => {
    // The caller treats null as a failure; manufacturing a string here would hide
    // a broken mandate behind a form that looks ready.
    const stripe = {
      setupIntents: {
        create: vi
          .fn()
          .mockResolvedValue({ id: "seti_1", client_secret: null }),
      },
    } as unknown as Stripe;

    const result = await createSetupIntentForCustomer(stripe, {
      customerId: "cus_1",
    });

    expect(result.clientSecret).toBeNull();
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
