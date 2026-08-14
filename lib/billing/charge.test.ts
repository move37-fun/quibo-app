import Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Hoisted mocks so the vi.mock factories below can reference them safely.
const h = vi.hoisted(() => ({
  stripeMock: {
    paymentIntents: { create: vi.fn() },
    setupIntents: { retrieve: vi.fn() },
  },
  store: {
    get: vi.fn(),
    attachPaymentMethod: vi.fn(),
    recordChargeAttempt: vi.fn(),
    updateChargeStatus: vi.fn(),
  },
  state: { eligible: true },
}));

vi.mock("@/config/billing", () => ({
  // The real comparison, not a stubbed boolean: this suite has to prove the gate is
  // applied to the cohort STORED on the payment record, which a stub that ignores
  // its argument could not show.
  isBillingEligible: (cohort: string | null | undefined) =>
    h.state.eligible && cohort === "test-2",
  QUIBO_FEE_AMOUNT: 9900,
  QUIBO_FEE_CURRENCY: "gbp",
  PAID_COHORT: "test-2",
  QUIBO_STATEMENT_DESCRIPTOR_SUFFIX: "QUIBO",
}));
vi.mock("@/lib/stripe/server", () => ({ getStripe: () => h.stripeMock }));
vi.mock("@/lib/billing/store", () => ({ getPaymentStore: () => h.store }));

import { chargeFilingFee } from "./charge";

const RECORD = {
  id: "pay_1",
  leadId: "lead_1",
  cohort: "test-2",
  stripeCustomerId: "cus_1",
  stripeSetupIntentId: "seti_1",
  stripePaymentMethodId: "pm_1",
  stripePaymentIntentId: null,
  amountPence: 9900,
  currency: "gbp",
  status: "mandate_saved" as const,
};

beforeEach(() => {
  vi.clearAllMocks();
  h.state.eligible = true;
  h.store.get.mockResolvedValue(RECORD);
  h.store.attachPaymentMethod.mockResolvedValue({ ok: true });
  h.store.recordChargeAttempt.mockResolvedValue({ ok: true });
  h.store.updateChargeStatus.mockResolvedValue({ ok: true });
});

describe("chargeFilingFee", () => {
  // The cohort now comes off the payment record, so First-20 safety is proved by a
  // First-20 RECORD rather than by stubbing the gate to false. No caller input can
  // change this outcome, which is the point.
  it("skips (never charges) a payment whose stored cohort is First-20", async () => {
    h.store.get.mockResolvedValue({ ...RECORD, cohort: "first-20" });
    const result = await chargeFilingFee({ paymentId: "pay_1" });
    expect(result).toEqual({ status: "skipped" });
    expect(h.stripeMock.paymentIntents.create).not.toHaveBeenCalled();
  });

  it("skips a payment with no stored cohort at all", async () => {
    h.store.get.mockResolvedValue({ ...RECORD, cohort: null });
    const result = await chargeFilingFee({ paymentId: "pay_1" });
    expect(result).toEqual({ status: "skipped" });
    expect(h.stripeMock.paymentIntents.create).not.toHaveBeenCalled();
  });

  it("skips everything while BILLING_ENABLED is false", async () => {
    h.state.eligible = false;
    const result = await chargeFilingFee({ paymentId: "pay_1" });
    expect(result).toEqual({ status: "skipped" });
    expect(h.stripeMock.paymentIntents.create).not.toHaveBeenCalled();
  });

  it("returns succeeded and records the charge on a successful PaymentIntent", async () => {
    h.stripeMock.paymentIntents.create.mockResolvedValue({
      id: "pi_ok",
      status: "succeeded",
    });
    const result = await chargeFilingFee({
      paymentId: "pay_1",
    });
    expect(result).toEqual({ status: "succeeded", paymentIntentId: "pi_ok" });
    expect(h.store.recordChargeAttempt).toHaveBeenCalledWith("pay_1", "pi_ok");
    expect(h.store.updateChargeStatus).toHaveBeenCalledWith(
      "pi_ok",
      "succeeded",
    );
  });

  it("passes a stable idempotency key so a retry can't double-charge", async () => {
    h.stripeMock.paymentIntents.create.mockResolvedValue({
      id: "pi_ok",
      status: "succeeded",
    });
    await chargeFilingFee({ paymentId: "pay_1" });
    const [, options] = h.stripeMock.paymentIntents.create.mock.calls[0];
    expect(options).toEqual({ idempotencyKey: "filing-fee-pay_1" });
  });

  // The Stripe account is shared with other products, so its account-wide
  // descriptor is not ours to change. The suffix is what puts "QUIBO" on the
  // subbie's statement line at all.
  it("passes a statement_descriptor_suffix so the charge is recognisable on a shared account", async () => {
    h.stripeMock.paymentIntents.create.mockResolvedValue({
      id: "pi_ok",
      status: "succeeded",
    });
    await chargeFilingFee({ paymentId: "pay_1" });
    const [params] = h.stripeMock.paymentIntents.create.mock.calls[0];
    expect(params.statement_descriptor_suffix).toBe("QUIBO");
  });

  // The amount is agreed with the subbie at mandate time and persisted on the
  // payment row. Reading QUIBO_FEE_AMOUNT here instead would charge whatever the
  // config says TODAY — a different figure once the fee is banded or the
  // introductory price ends, and a silent re-pricing of mandates already signed.
  it("charges the amount authorised at mandate time, not the current config value", async () => {
    h.store.get.mockResolvedValue({ ...RECORD, amountPence: 1_000 });
    h.stripeMock.paymentIntents.create.mockResolvedValue({
      id: "pi_ok",
      status: "succeeded",
    });
    await chargeFilingFee({ paymentId: "pay_1" });
    const [params] = h.stripeMock.paymentIntents.create.mock.calls[0];
    expect(params.amount).toBe(1_000);
    expect(params.amount).not.toBe(9900);
  });

  it("refuses to charge a mandate that carries no authorised amount", async () => {
    // No fallback to a default price: an unpriced mandate is a broken record, and
    // charging a guess is worse than charging nothing.
    h.store.get.mockResolvedValue({ ...RECORD, amountPence: null });
    const result = await chargeFilingFee({
      paymentId: "pay_1",
    });
    expect(result).toEqual({ status: "failed" });
    expect(h.stripeMock.paymentIntents.create).not.toHaveBeenCalled();
  });

  it("returns a failed status (does NOT throw) on a declined card", async () => {
    const declined = new Stripe.errors.StripeCardError({
      type: "card_error",
      code: "card_declined",
      message: "Your card was declined.",
      payment_intent: { id: "pi_declined" },
    } as unknown as Stripe.StripeRawError);
    h.stripeMock.paymentIntents.create.mockRejectedValue(declined);

    const result = await chargeFilingFee({
      paymentId: "pay_1",
    });
    expect(result).toEqual({
      status: "failed",
      paymentIntentId: "pi_declined",
    });
    expect(h.store.updateChargeStatus).toHaveBeenCalledWith(
      "pi_declined",
      "failed",
      "card_declined",
    );
  });
});
