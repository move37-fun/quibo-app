import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { MemoryPaymentStore, SupabasePaymentStore } from "./store";

it("binds a payment to one original authorization and refuses another lead or replacement", async () => {
  const store = new MemoryPaymentStore();
  expect(typeof store.bindPaymentAuthorization).toBe("function");
  const payment = await store.createMandate({
    leadId: "lead",
    stripeCustomerId: "cus_test",
    stripeSetupIntentId: "seti_test",
    amountPence: 4900,
    currency: "gbp",
  });
  const id = String(payment.id);
  expect(await store.bindPaymentAuthorization(id, "original", "foreign")).toBe(
    false,
  );
  expect(await store.bindPaymentAuthorization(id, "original", "lead")).toBe(
    true,
  );
  expect(await store.bindPaymentAuthorization(id, "original", "lead")).toBe(
    true,
  );
  expect(await store.bindPaymentAuthorization(id, "later", "lead")).toBe(false);
  expect(await store.authorizationForPayment(id, "lead")).toBe("original");
});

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

describe("one purchase across replacement cards", () => {
  const mandate = {
    leadId: "one-lead",
    cohort: "test-2",
    stripeCustomerId: "cus",
    stripeSetupIntentId: "seti",
    amountPence: 9900,
    currency: "gbp",
  };
  it("allows only one concurrent charge claim across two saved cards", async () => {
    const store = new MemoryPaymentStore();
    const a = (await store.createMandate(mandate)).id ?? "missing-test-mandate";
    const b = (await store.createMandate(mandate)).id ?? "missing-test-mandate";
    await store.attachPaymentMethod(a, "pm_a");
    await store.attachPaymentMethod(b, "pm_b");
    expect(
      await Promise.all([store.claimCharge(a), store.claimCharge(b)]),
    ).toEqual([true, false]);
    expect((await store.pendingPaymentForLead("one-lead"))?.id).toBe(a);
    await store.recordChargeAttempt(a, "pi_a");
    await store.updateChargeStatus("pi_a", "succeeded");
    expect(await store.claimCharge(b)).toBe(false);
  });
  it("permits replacement only after a definitive decline", async () => {
    const store = new MemoryPaymentStore();
    const a = (await store.createMandate(mandate)).id ?? "missing-test-mandate";
    const b = (await store.createMandate(mandate)).id ?? "missing-test-mandate";
    await store.attachPaymentMethod(a, "pm_a");
    await store.attachPaymentMethod(b, "pm_b");
    await store.claimCharge(a);
    await store.recordChargeAttempt(a, "pi_a");
    await store.updateChargeStatus("pi_a", "failed");
    expect(await store.claimCharge(b)).toBe(true);
  });
});

describe("Supabase purchase reservation", () => {
  it.each([
    { data: null, error: { message: "RPC missing" } },
    { data: false, error: null },
  ])("fails closed without an atomic claim: %s", async (response) => {
    const rpc = vi.fn().mockResolvedValue(response);
    const store = new SupabasePaymentStore({
      rpc,
    } as unknown as SupabaseClient);
    expect(await store.claimCharge("payment-id")).toBe(false);
  });
});
