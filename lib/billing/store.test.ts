import { describe, expect, it } from "vitest";
import { MemoryPaymentStore } from "./store";

describe("MemoryPaymentStore — profile_id", () => {
  it("persists and reads back the profile a mandate belongs to", async () => {
    const store = new MemoryPaymentStore();
    const saved = await store.createMandate({
      leadId: "lead-1",
      profileId: "profile-1",
      cohort: "first-20",
      stripeCustomerId: "cus_1",
      stripeSetupIntentId: "seti_1",
      amountPence: 1_000,
      currency: "gbp",
    });
    expect(saved.ok).toBe(true);

    const row = await store.get(String(saved.id));
    expect(row?.profileId).toBe("profile-1");
  });

  it("keeps profileId null when a mandate is created without one", async () => {
    // Nullable on purpose: the one pre-existing live row has no profile until it
    // is backfilled by hand, and it must still be readable and chargeable.
    const store = new MemoryPaymentStore();
    const saved = await store.createMandate({
      leadId: "lead-1",
      cohort: "first-20",
      stripeCustomerId: "cus_1",
      stripeSetupIntentId: "seti_1",
      amountPence: 1_000,
      currency: "gbp",
    });

    const row = await store.get(String(saved.id));
    expect(row?.profileId).toBeNull();
  });
});

describe("customerForProfile", () => {
  it("returns the person's most recent Stripe Customer id", async () => {
    const store = new MemoryPaymentStore();
    const base = {
      cohort: "first-20",
      stripeSetupIntentId: "seti_1",
      amountPence: 1_000,
      currency: "gbp",
    };
    await store.createMandate({
      ...base,
      leadId: "lead-1",
      profileId: "profile-1",
      stripeCustomerId: "cus_first",
    });
    await store.createMandate({
      ...base,
      leadId: "lead-2",
      profileId: "profile-1",
      stripeCustomerId: "cus_second",
    });

    expect(await store.customerForProfile("profile-1")).toBe("cus_second");
  });

  it("returns null for a profile with no payments", async () => {
    const store = new MemoryPaymentStore();
    expect(await store.customerForProfile("nobody")).toBeNull();
  });

  it("does not leak another person's Customer", async () => {
    // The whole safety property: reusing a Customer across people would put one
    // subbie's saved card behind another subbie's mandate.
    const store = new MemoryPaymentStore();
    await store.createMandate({
      leadId: "lead-1",
      profileId: "profile-1",
      cohort: "first-20",
      stripeCustomerId: "cus_1",
      stripeSetupIntentId: "seti_1",
      amountPence: 1_000,
      currency: "gbp",
    });

    expect(await store.customerForProfile("profile-2")).toBeNull();
  });
});

it("finds a confirmed charge even after a newer mandate exists", async () => {
  const store = new MemoryPaymentStore();
  const first = await store.createMandate({
    leadId: "lead-1",
    cohort: "paid",
    stripeCustomerId: "cus_1",
    stripeSetupIntentId: "seti_1",
    amountPence: 1_000,
    currency: "gbp",
  });
  await store.recordChargeAttempt(String(first.id), "pi_1");
  await store.updateChargeStatus("pi_1", "succeeded");
  await store.createMandate({
    leadId: "lead-1",
    cohort: "paid",
    stripeCustomerId: "cus_1",
    stripeSetupIntentId: "seti_2",
    amountPence: 1_000,
    currency: "gbp",
  });
  expect((await store.latestMandateForLead("lead-1"))?.status).toBe(
    "mandate_pending",
  );
  expect((await store.successfulPaymentForLead("lead-1"))?.id).toBe(first.id);
  expect(await store.successfulPaymentForLead("lead-2")).toBeNull();
});
