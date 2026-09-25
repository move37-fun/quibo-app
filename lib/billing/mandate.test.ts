import { beforeEach, describe, expect, it, vi } from "vitest";

// Hoisted so the vi.mock factories below can reference them safely.
const h = vi.hoisted(() => ({
  stripeMock: {
    customers: { create: vi.fn() },
    setupIntents: { create: vi.fn() },
  },
  paymentStore: { createMandate: vi.fn(), customerForProfile: vi.fn() },
  cohort: { resolveCohortForLead: vi.fn() },
  waitlist: { offerFor: vi.fn() },
  envPrice: { value: null as string | null },
  state: { billingEnabled: true },
}));

vi.mock("@/config/billing", async () => {
  // The REAL gate and the REAL pricing, not stubs: this suite exists to prove both
  // are applied to the SERVER-RESOLVED cohort, so faking either would defeat the
  // point. A hand-written copy of the gate used to live here, and it silently kept
  // asserting the old one-cohort rule after the real gate widened.
  const actual =
    await vi.importActual<typeof import("@/config/billing")>(
      "@/config/billing",
    );
  return {
    ...actual,
    // Only the outer go-live flag is made controllable, so a test can prove the
    // gate closes with billing off without editing a shipped constant.
    isBillingEligible: (cohort: string | null | undefined) =>
      h.state.billingEnabled && actual.isBillingEligible(cohort),
  };
});
vi.mock("@/lib/stripe/server", () => ({ getStripe: () => h.stripeMock }));
vi.mock("@/lib/billing/store", () => ({
  getPaymentStore: () => h.paymentStore,
}));
vi.mock("@/lib/billing/cohort", () => ({
  resolveCohortForLead: h.cohort.resolveCohortForLead,
}));
vi.mock("@/lib/env", () => ({
  readEnv: (key: string) =>
    key === "WAITLIST_LAUNCH_PRICE_PENCE" ? h.envPrice.value : "pk_test_probe",
}));
vi.mock("@/lib/waitlist/store", () => ({ getWaitlistStore: () => h.waitlist }));

import { createMandate } from "./mandate";

beforeEach(() => {
  vi.clearAllMocks();
  h.state.billingEnabled = true;
  h.envPrice.value = null;
  h.waitlist.offerFor.mockResolvedValue({ kind: "none" });
  h.cohort.resolveCohortForLead.mockResolvedValue("test-2");
  h.stripeMock.customers.create.mockResolvedValue({ id: "cus_1" });
  h.stripeMock.setupIntents.create.mockResolvedValue({
    id: "seti_1",
    client_secret: "seti_1_secret",
  });
  h.paymentStore.createMandate.mockResolvedValue({ ok: true, id: "pay_1" });
  // Default to "no existing Customer" so every pre-existing test in this file
  // (none of which know about profiles) still takes the create-a-Customer branch
  // instead of failing on an unmocked resolved value.
  h.paymentStore.customerForProfile.mockResolvedValue(null);
});

describe("createMandate cohort resolution", () => {
  it("saves half the announced launch price for a waitlist member", async () => {
    h.waitlist.offerFor.mockResolvedValue({ kind: "member", percent: 50 });
    h.envPrice.value = "9901";
    const result = await createMandate({
      leadId: "lead_1",
      profileId: null,
      claimPence: 500_000,
    });
    expect(result).toMatchObject({ ok: true, amountPence: 4_951 });
    expect(h.paymentStore.createMandate).toHaveBeenCalledWith(
      expect.objectContaining({ amountPence: 4_951 }),
    );
  });

  it("refuses a waitlist member before the launch price is set or when offer lookup fails", async () => {
    h.waitlist.offerFor.mockResolvedValue({ kind: "member", percent: 50 });
    expect(
      (
        await createMandate({
          leadId: "lead_1",
          profileId: null,
          claimPence: 500_000,
        })
      ).ok,
    ).toBe(false);
    h.waitlist.offerFor.mockResolvedValue({ kind: "error" });
    h.envPrice.value = "9901";
    expect(
      (
        await createMandate({
          leadId: "lead_1",
          profileId: null,
          claimPence: 500_000,
        })
      ).ok,
    ).toBe(false);
    expect(h.stripeMock.customers.create).not.toHaveBeenCalled();
  });
  it("resolves the cohort from the lead, not from the caller", async () => {
    await createMandate({
      leadId: "lead_1",
      profileId: "profile-1",
      claimPence: 500_000,
    });
    expect(h.cohort.resolveCohortForLead).toHaveBeenCalledWith("lead_1");
  });

  // THE test in this file, and its POINT MOVED on 19 Aug 2026. It used to assert
  // that a launch-cohort lead got nothing at all. Now they get a mandate — at £10,
  // Rich's review price — so what has to be proved is that the SERVER-RESOLVED
  // cohort, not the caller, chose that price. The hole this guards is still the
  // "fabricate attribution" one from lib/leads/store.ts's campaign comment, but the
  // damage has changed shape: a caller that could name its own cohort would now be
  // choosing between £10 and £99 on someone else's card.
  it("prices a launch-cohort lead at the £10 discount, from the resolved cohort", async () => {
    h.cohort.resolveCohortForLead.mockResolvedValue("first-20");
    const result = await createMandate({
      leadId: "lead_1",
      profileId: "profile-1",
      // A £5,000 claim, so the paid cohort's band would be £99 — proving the £10
      // comes from the cohort and not from the claim.
      claimPence: 500_000,
    });
    expect(result).toMatchObject({ ok: true, amountPence: 1_000 });
    const [mandate] = h.paymentStore.createMandate.mock.calls[0];
    expect(mandate.amountPence).toBe(1_000);
    expect(mandate.cohort).toBe("first-20");
  });

  it("refuses a cohort we have never priced", async () => {
    // Default-closed on the unrecognised: a cohort string nobody has given a price
    // must not fall through to either figure.
    h.cohort.resolveCohortForLead.mockResolvedValue("test-3");
    const result = await createMandate({
      leadId: "lead_1",
      profileId: "profile-1",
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
      profileId: "profile-1",
      claimPence: 500_000,
    });
    expect(result.ok).toBe(false);
    expect(h.stripeMock.customers.create).not.toHaveBeenCalled();
  });

  it("refuses an unknown lead id", async () => {
    h.cohort.resolveCohortForLead.mockResolvedValue(undefined);
    const result = await createMandate({
      leadId: "nope",
      profileId: "profile-1",
      claimPence: 500_000,
    });
    expect(result.ok).toBe(false);
  });

  it("still refuses the paid cohort while BILLING_ENABLED is false", async () => {
    h.state.billingEnabled = false;
    const result = await createMandate({
      leadId: "lead_1",
      profileId: "profile-1",
      claimPence: 500_000,
    });
    expect(result.ok).toBe(false);
    expect(h.stripeMock.customers.create).not.toHaveBeenCalled();
  });

  it("creates the mandate for a genuine paid-cohort lead, at the published band", async () => {
    const result = await createMandate({
      leadId: "lead_1",
      profileId: "profile-1",
      claimPence: 500_000,
      email: "subbie@example.com",
    });
    expect(result).toEqual({
      ok: true,
      clientSecret: "seti_1_secret",
      customerId: "cus_1",
      paymentId: "pay_1",
      publishableKey: "pk_test_probe",
      // £99: a £5,000 claim is over the £999 boundary. This asserted £10 until
      // 19 Aug 2026 — the inversion that would have charged the paid cohort the
      // launch cohort's price, against the figure published on the homepage.
      amountPence: 9_900,
    });
    // The cohort persisted against the payment is the resolved one, so the charge
    // later re-checks the same value the mandate was created under.
    const [mandate] = h.paymentStore.createMandate.mock.calls[0];
    expect(mandate.cohort).toBe("test-2");
  });
});

describe("createMandate — one Stripe Customer per person", () => {
  it("REUSES the person's existing Customer instead of creating one", async () => {
    // The bug this fixes: stripe_customer_id was per payments row, so a second
    // mandate (a second tax year, or a retry after a decline) minted a second
    // Stripe Customer for the same human. Asserting against the Stripe client
    // itself (not our wrapper) is the stronger claim: no Customer object was
    // created in Stripe at all, not just "our function wasn't called".
    h.paymentStore.customerForProfile.mockResolvedValue("cus_existing");

    const result = await createMandate({
      leadId: "lead-2",
      profileId: "profile-1",
      claimPence: 82_900,
    });

    expect(result.ok).toBe(true);
    expect(h.stripeMock.customers.create).not.toHaveBeenCalled();
    expect(h.stripeMock.setupIntents.create).toHaveBeenCalledWith(
      expect.objectContaining({ customer: "cus_existing" }),
    );
  });

  it("creates a Customer for a person who has none", async () => {
    // customerForProfile returns null on a read error as well as on a genuine
    // miss. The duplicate Customer that results is the accepted cost — the
    // alternative is a customer who cannot pay.
    h.paymentStore.customerForProfile.mockResolvedValue(null);

    const result = await createMandate({
      leadId: "lead-1",
      profileId: "profile-1",
      claimPence: 82_900,
    });

    expect(result.ok).toBe(true);
    expect(h.stripeMock.customers.create).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ profileId: "profile-1" }),
      }),
    );
  });

  it("does NOT reuse across people, even on a matching lead", async () => {
    // customerForProfile is keyed on the profile; this pins that a different
    // person never inherits a saved card.
    h.paymentStore.customerForProfile.mockResolvedValue(null);

    await createMandate({
      leadId: "lead-1",
      profileId: "profile-2",
      claimPence: 82_900,
    });

    expect(h.paymentStore.customerForProfile).toHaveBeenCalledWith("profile-2");
    expect(h.stripeMock.customers.create).toHaveBeenCalled();
  });

  it("persists the profileId on the payment row", async () => {
    h.paymentStore.customerForProfile.mockResolvedValue(null);

    await createMandate({
      leadId: "lead-1",
      profileId: "profile-1",
      claimPence: 82_900,
    });

    expect(h.paymentStore.createMandate).toHaveBeenCalledWith(
      expect.objectContaining({ profileId: "profile-1" }),
    );
  });
});

/**
 * The token path (Stage 4): the holder of an upload link saves a card without
 * ever signing in, so there is no verified profile to attach the mandate to.
 *
 * ⛔ Resolving one from the lead's email instead is forbidden, which is why
 * `profileId` is NULL here rather than looked up: `createCustomerAccount`
 * reports success for an account that already exists, so one mistyped address
 * at capture would attach a stranger's card record to this claim.
 */
describe("createMandate — no profile to attach the mandate to", () => {
  it("does not look up a Customer to reuse when there is no profile to key on", async () => {
    const result = await createMandate({
      leadId: "lead-1",
      profileId: null,
      claimPence: 82_900,
    });

    // THE assertion. `customerForProfile(null)` would be a lookup against a
    // column whose nulls belong to unrelated leads, so the answer it returned
    // would be some other subbie's Stripe Customer.
    expect(h.paymentStore.customerForProfile).not.toHaveBeenCalled();
    // And the mandate still completes, on a freshly minted Customer — skipping
    // the reuse lookup must not turn into skipping the Customer.
    expect(result.ok).toBe(true);
    expect(h.stripeMock.customers.create).toHaveBeenCalled();
  });

  it("traces the Customer back to the lead, and invents no profile id for it", async () => {
    await createMandate({
      leadId: "lead-1",
      profileId: null,
      claimPence: 82_900,
    });

    expect(h.stripeMock.customers.create).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          // The only id a Stripe-side human can trace this Customer by, since
          // there is no profile.
          leadId: "lead-1",
          // ⚠️ EMPTY STRING, NEVER THE TEXT "null". Stripe metadata values must
          // be strings, so a `String(input.profileId)` would write a profile id
          // that reads as real and resolves to nothing.
          profileId: "",
        }),
      }),
    );
  });

  it("writes no profile id onto the payment row", async () => {
    await createMandate({
      leadId: "lead-1",
      profileId: null,
      claimPence: 82_900,
    });

    const [mandate] = h.paymentStore.createMandate.mock.calls[0];
    // `?? null` rather than `toBeUndefined`: the store already coerces an absent
    // profile to NULL, so either is correct, while the string "null" is the
    // failure this pins and would pass a looser check.
    expect(mandate.profileId ?? null).toBeNull();
  });
});
