import { beforeEach, describe, expect, it, vi } from "vitest";

// Hoisted so the vi.mock factories below can reference them safely.
const h = vi.hoisted(() => ({
  stripeMock: {
    customers: { create: vi.fn() },
    setupIntents: { create: vi.fn() },
  },
  paymentStore: { createMandate: vi.fn() },
  cohort: { resolveCohortForLead: vi.fn() },
  state: { billingEnabled: true },
}));

vi.mock("@/config/billing", () => ({
  // The real gate, not a stub: this suite exists to prove the gate is applied to
  // the SERVER-RESOLVED cohort, so faking it would defeat the point.
  isBillingEligible: (cohort: string | null | undefined) =>
    h.state.billingEnabled && cohort === "test-2",
  PAID_COHORT: "test-2",
  QUIBO_FEE_CURRENCY: "gbp",
  feeToChargePence: () => 1_000,
}));
vi.mock("@/lib/stripe/server", () => ({ getStripe: () => h.stripeMock }));
vi.mock("@/lib/billing/store", () => ({
  getPaymentStore: () => h.paymentStore,
}));
vi.mock("@/lib/billing/cohort", () => ({
  resolveCohortForLead: h.cohort.resolveCohortForLead,
}));
vi.mock("@/lib/env", () => ({ readEnv: () => "pk_test_probe" }));

import { createMandate } from "./mandate";

beforeEach(() => {
  vi.clearAllMocks();
  h.state.billingEnabled = true;
  h.cohort.resolveCohortForLead.mockResolvedValue("test-2");
  h.stripeMock.customers.create.mockResolvedValue({ id: "cus_1" });
  h.stripeMock.setupIntents.create.mockResolvedValue({
    id: "seti_1",
    client_secret: "seti_1_secret",
  });
  h.paymentStore.createMandate.mockResolvedValue({ ok: true, id: "pay_1" });
});

describe("createMandate cohort resolution", () => {
  it("resolves the cohort from the lead, not from the caller", async () => {
    await createMandate({ leadId: "lead_1", claimPence: 500_000 });
    expect(h.cohort.resolveCohortForLead).toHaveBeenCalledWith("lead_1");
  });

  // THE test in this file. A client that names the paid cohort for a First-20 lead
  // must get nothing — this is the "fabricate attribution" hole from
  // lib/leads/store.ts's campaign comment, but with money attached.
  it("refuses a First-20 lead even though Stripe is configured and billing is on", async () => {
    h.cohort.resolveCohortForLead.mockResolvedValue("first-20");
    const result = await createMandate({
      leadId: "lead_1",
      claimPence: 500_000,
    });
    expect(result.ok).toBe(false);
    expect(h.stripeMock.customers.create).not.toHaveBeenCalled();
    expect(h.stripeMock.setupIntents.create).not.toHaveBeenCalled();
    expect(h.paymentStore.createMandate).not.toHaveBeenCalled();
  });

  it("refuses a lead with no cohort at all", async () => {
    // Every existing lead is NULL after the migration, so "absent" is the common
    // case and must be closed, not open.
    h.cohort.resolveCohortForLead.mockResolvedValue(null);
    const result = await createMandate({
      leadId: "lead_1",
      claimPence: 500_000,
    });
    expect(result.ok).toBe(false);
    expect(h.stripeMock.customers.create).not.toHaveBeenCalled();
  });

  it("refuses an unknown lead id", async () => {
    h.cohort.resolveCohortForLead.mockResolvedValue(undefined);
    const result = await createMandate({ leadId: "nope", claimPence: 500_000 });
    expect(result.ok).toBe(false);
  });

  it("still refuses the paid cohort while BILLING_ENABLED is false", async () => {
    h.state.billingEnabled = false;
    const result = await createMandate({
      leadId: "lead_1",
      claimPence: 500_000,
    });
    expect(result.ok).toBe(false);
    expect(h.stripeMock.customers.create).not.toHaveBeenCalled();
  });

  it("creates the mandate for a genuine paid-cohort lead", async () => {
    const result = await createMandate({
      leadId: "lead_1",
      claimPence: 500_000,
      email: "subbie@example.com",
    });
    expect(result).toEqual({
      ok: true,
      clientSecret: "seti_1_secret",
      customerId: "cus_1",
      paymentId: "pay_1",
      publishableKey: "pk_test_probe",
      amountPence: 1_000,
    });
    // The cohort persisted against the payment is the resolved one, so the charge
    // later re-checks the same value the mandate was created under.
    const [mandate] = h.paymentStore.createMandate.mock.calls[0];
    expect(mandate.cohort).toBe("test-2");
  });
});
