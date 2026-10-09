import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  cohort: "paid" as string | null,
  status: "succeeded" as string | null,
  previousSuccess: false,
}));
vi.mock("@/config/billing", () => ({
  isBillingEligible: (cohort: string | null) => cohort === "paid",
  isFreeFilingCohort: (cohort: string | null) => cohort === "free",
}));
vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({ cohortFor: async () => state.cohort }),
}));
vi.mock("@/lib/billing/store", () => ({
  getPaymentStore: () => ({
    pendingPaymentForLead: async () => null,
    successfulPaymentForLead: async () =>
      state.previousSuccess ? { status: "succeeded" } : null,
    latestMandateForLead: async () =>
      state.status ? { status: state.status } : null,
  }),
}));

import { returnEntitlement } from "./return-entitlement";

describe("returnEntitlement", () => {
  beforeEach(() => {
    state.cohort = "paid";
    state.status = "succeeded";
    state.previousSuccess = false;
  });
  it("keeps the return unlocked after a later card mandate is created", async () => {
    state.previousSuccess = true;
    state.status = "mandate_pending";
    expect(await returnEntitlement("lead")).toEqual({ kind: "ready" });
  });
  it("unlocks only a confirmed charge", async () => {
    expect(await returnEntitlement("lead")).toEqual({ kind: "ready" });
    state.status = "charge_pending";
    expect(await returnEntitlement("lead")).toEqual({
      kind: "payment_pending",
    });
    state.status = "failed";
    expect(await returnEntitlement("lead")).toEqual({ kind: "payment_failed" });
    state.status = null;
    expect(await returnEntitlement("lead")).toEqual({ kind: "card_required" });
  });
  it("requires payment even for a former free cohort and fails closed on unknown ones", async () => {
    state.cohort = "free";
    state.status = null;
    expect(await returnEntitlement("lead")).toEqual({
      kind: "payment_pending",
    });
    state.cohort = null;
    expect(await returnEntitlement("lead")).toEqual({
      kind: "payment_pending",
    });
    state.cohort = "unrecognised";
    expect(await returnEntitlement("lead")).toEqual({
      kind: "payment_pending",
    });
  });
});

it("preserves a successful historical payment when billing or its cohort is closed", async () => {
  state.cohort = "free";
  state.previousSuccess = true;
  state.status = null;
  expect(await returnEntitlement("lead")).toEqual({ kind: "ready" });
});
