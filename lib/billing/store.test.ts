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
