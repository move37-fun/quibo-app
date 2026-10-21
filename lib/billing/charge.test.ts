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
    claimCharge: vi.fn(),
    releaseUnsentCharge: vi.fn(),
    attachPaymentMethod: vi.fn(),
    recordChargeAttempt: vi.fn(),
    updateChargeStatus: vi.fn(),
  },
  state: { eligible: true },
}));

vi.mock("@/config/billing", async () => {
  // The REAL gate, not a hand-written copy of it: this suite has to prove the gate
  // is applied to the cohort STORED on the payment record. A copy lived here and
  // went on asserting the old paid-cohort-only rule after the real gate widened to
  // admit the launch cohort — so the suite passed while describing behaviour the
  // app no longer had.
  const actual =
    await vi.importActual<typeof import("@/config/billing")>(
      "@/config/billing",
    );
  return {
    ...actual,
    isBillingEligible: (cohort: string | null | undefined) =>
      h.state.eligible && actual.isBillingEligible(cohort),
  };
});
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
  h.store.claimCharge.mockResolvedValue(true);
  h.store.attachPaymentMethod.mockResolvedValue({ ok: true });
  h.store.recordChargeAttempt.mockResolvedValue({ ok: true });
  h.store.updateChargeStatus.mockResolvedValue({ ok: true });
});

describe("chargeFilingFee — never twice for the same mandate", () => {
  // This guard is deliberately INDEPENDENT of the one-authorisation check in
  // POST /api/dashboard/authorize. That one reads `return_authorizations`, whose
  // store cannot tell "no row" from "read failed", so it fails open during an
  // outage. This one reads the payment row being charged, so it holds even then.
  it("skips a record whose charge already succeeded", async () => {
    h.store.get.mockResolvedValue({ ...RECORD, status: "succeeded" });
    const result = await chargeFilingFee({ paymentId: "pay_1" });
    expect(result).toEqual({ status: "skipped" });
    expect(h.stripeMock.paymentIntents.create).not.toHaveBeenCalled();
  });

  it("skips a record with a charge already in flight", async () => {
    // charge_pending means a PaymentIntent exists and the webhook has not yet
    // settled it. Charging again here would take the fee twice for one mandate.
    h.store.get.mockResolvedValue({ ...RECORD, status: "charge_pending" });
    const result = await chargeFilingFee({ paymentId: "pay_1" });
    expect(result).toEqual({ status: "skipped" });
    expect(h.stripeMock.paymentIntents.create).not.toHaveBeenCalled();
  });

  it("DOES charge after a decline — a failed card is a legitimate retry", async () => {
    // The asymmetry is the point: `failed` means no money was taken and the
    // authorisation it belongs to is already recorded, so a retry must stay open.
    // Refusing it would strand a customer who fixed their card.
    h.store.get.mockResolvedValue({ ...RECORD, status: "failed" });
    h.stripeMock.paymentIntents.create.mockResolvedValue({
      id: "pi_retry",
      status: "succeeded",
    });
    const result = await chargeFilingFee({ paymentId: "pay_1" });
    expect(result).toEqual({
      status: "succeeded",
      paymentIntentId: "pi_retry",
    });
  });
});

describe("chargeFilingFee", () => {
  // The cohort comes off the payment record, so cohort behaviour is proved by the
  // RECORD rather than by stubbing the gate. No caller input can change the
  // outcome, which is the point.
  //
  // ⚠️ THIS CASE FLIPPED on 19 Aug 2026: a launch-cohort payment is now charged, at
  // the £10 the mandate stored, because Rich priced that cohort rather than
  // exempting it. The amount still comes off the record and is never re-derived
  // here, so a £10 mandate charges £10 even though the paid cohort's band is £99.
  it("charges a launch-cohort payment for the £10 its mandate stored", async () => {
    h.stripeMock.paymentIntents.create.mockResolvedValue({
      id: "pi_1",
      status: "succeeded",
    });
    h.store.get.mockResolvedValue({
      ...RECORD,
      cohort: "first-20",
      amountPence: 1_000,
    });
    const result = await chargeFilingFee({ paymentId: "pay_1" });
    expect(result).toEqual({ status: "succeeded", paymentIntentId: "pi_1" });
    const [args] = h.stripeMock.paymentIntents.create.mock.calls[0];
    expect(args.amount).toBe(1_000);
  });

  it("skips a payment whose stored cohort we have never priced", async () => {
    // Default-closed on the unrecognised — the property that survived the widening.
    h.store.get.mockResolvedValue({ ...RECORD, cohort: "test-3" });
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

  it("keeps a successful Stripe charge pending when its status cannot be saved", async () => {
    h.stripeMock.paymentIntents.create.mockResolvedValue({
      id: "pi_unrecorded",
      status: "succeeded",
    });
    h.store.updateChargeStatus.mockResolvedValue({
      ok: false,
      error: "Could not update charge status.",
    });

    expect(await chargeFilingFee({ paymentId: "pay_1" })).toEqual({
      status: "processing",
      paymentIntentId: "pi_unrecorded",
    });
    expect(h.store.recordChargeAttempt).toHaveBeenCalledWith(
      "pay_1",
      "pi_unrecorded",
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

it("does not contact Stripe when another card owns the charge claim", async () => {
  h.store.claimCharge.mockResolvedValue(false);
  expect(await chargeFilingFee({ paymentId: "pay_1" })).toEqual({
    status: "skipped",
  });
  expect(h.stripeMock.paymentIntents.create).not.toHaveBeenCalled();
});

it("resumes a lost Stripe response on the same payment and idempotency key", async () => {
  h.store.get.mockResolvedValue({
    ...RECORD,
    status: "charge_pending",
    updatedAt: new Date().toISOString(),
  });
  h.stripeMock.paymentIntents.create.mockResolvedValue({
    id: "pi_recovered",
    status: "succeeded",
  });
  expect(await chargeFilingFee({ paymentId: "pay_1" })).toEqual({
    status: "succeeded",
    paymentIntentId: "pi_recovered",
  });
  expect(h.stripeMock.paymentIntents.create).toHaveBeenCalledWith(
    expect.anything(),
    { idempotencyKey: "filing-fee-pay_1" },
  );
});
it("does not resume an unresolved charge outside Stripe's idempotency retention", async () => {
  h.store.get.mockResolvedValue({
    ...RECORD,
    status: "charge_pending",
    updatedAt: "2025-01-01T00:00:00Z",
  });
  expect(await chargeFilingFee({ paymentId: "pay_1" })).toEqual({
    status: "skipped",
  });
  expect(h.stripeMock.paymentIntents.create).not.toHaveBeenCalled();
});
