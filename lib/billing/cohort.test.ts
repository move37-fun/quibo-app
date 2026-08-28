import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  leadStore: { cohortFor: vi.fn(), assignCohortIfUnset: vi.fn() },
  authStore: { servedClientCount: vi.fn() },
}));

vi.mock("@/lib/leads/store", () => ({ getLeadStore: () => h.leadStore }));
vi.mock("@/lib/recompute/authorisation-store", () => ({
  getAuthorisationStore: () => h.authStore,
}));

import {
  LAUNCH_COHORT,
  LAUNCH_COHORT_ALLOWANCE,
  PAID_COHORT,
  PAID_COHORT_ASSIGNMENT_ENABLED,
} from "@/config/billing";
import { resolveCohortForLead } from "./cohort";

beforeEach(() => {
  vi.clearAllMocks();
  h.leadStore.cohortFor.mockResolvedValue(null);
  h.leadStore.assignCohortIfUnset.mockImplementation(
    async (_id: string, cohort: string) => cohort,
  );
  h.authStore.servedClientCount.mockResolvedValue(0);
});

describe("resolveCohortForLead", () => {
  // Write-once is the point: a customer's cohort — and therefore their price —
  // must not change because OTHER clients were served after they signed up.
  it("returns the stored cohort without recounting when one is already set", async () => {
    h.leadStore.cohortFor.mockResolvedValue(PAID_COHORT);
    await expect(resolveCohortForLead("lead_1")).resolves.toBe(PAID_COHORT);
    expect(h.authStore.servedClientCount).not.toHaveBeenCalled();
    expect(h.leadStore.assignCohortIfUnset).not.toHaveBeenCalled();
  });

  it("never re-decides a launch-cohort lead, whatever the count says", async () => {
    h.leadStore.cohortFor.mockResolvedValue(LAUNCH_COHORT);
    h.authStore.servedClientCount.mockResolvedValue(9_999);
    await expect(resolveCohortForLead("lead_1")).resolves.toBe(LAUNCH_COHORT);
    expect(h.leadStore.assignCohortIfUnset).not.toHaveBeenCalled();
  });

  // Guarded because the allowance is 0 since 28 Aug 2026: the only count below it is
  // negative, which this function refuses outright (see the fail-closed test at the
  // foot of this file), so there is no reachable "fewer than the allowance" state to
  // assert. Kept rather than deleted so reopening £10 places restores the coverage.
  it("assigns the launch cohort while fewer than the allowance have been served", async () => {
    if (LAUNCH_COHORT_ALLOWANCE <= 0) return;
    h.authStore.servedClientCount.mockResolvedValue(
      LAUNCH_COHORT_ALLOWANCE - 1,
    );
    await expect(resolveCohortForLead("lead_1")).resolves.toBe(LAUNCH_COHORT);
    expect(h.leadStore.assignCohortIfUnset).toHaveBeenCalledWith(
      "lead_1",
      LAUNCH_COHORT,
    );
  });

  // Crossing the allowance is permission, not the trigger: the promotion also needs
  // PAID_COHORT_ASSIGNMENT_ENABLED. Expressed against the live flag rather than
  // behind an `if`, so this keeps asserting something in both states — and inverts
  // by itself on the day that flag is flipped.
  it("assigns the paid cohort past the allowance only when the gate is open", async () => {
    const expected = PAID_COHORT_ASSIGNMENT_ENABLED
      ? PAID_COHORT
      : LAUNCH_COHORT;
    h.authStore.servedClientCount.mockResolvedValue(LAUNCH_COHORT_ALLOWANCE);
    await expect(resolveCohortForLead("lead_1")).resolves.toBe(expected);
    expect(h.leadStore.assignCohortIfUnset).toHaveBeenCalledWith(
      "lead_1",
      expected,
    );
  });

  // The point of the gate — though note what it does and does NOT buy, now that the
  // launch cohort is priced: it stops the £49/£99 BANDS being handed out on a row
  // count. It no longer means "no served count reaches a charge", because the launch
  // cohort it keeps assigning is itself chargeable at £10.
  it("never assigns the paid cohort while the gate is shut, however many are served", async () => {
    if (PAID_COHORT_ASSIGNMENT_ENABLED) return;
    for (const served of [LAUNCH_COHORT_ALLOWANCE, 9_999]) {
      h.authStore.servedClientCount.mockResolvedValue(served);
      await expect(resolveCohortForLead("lead_1")).resolves.toBe(LAUNCH_COHORT);
    }
  });

  // ⚠️ INVERTED ON 28 AUG 2026. It used to read "assigns the launch cohort on an
  // empty ledger — nobody served means nobody pays the bands", which was the correct
  // behaviour while £10 places existed. With the allowance retired to 0 an empty
  // ledger is a BANDS lead, and that is the change: campaign-3 leads are charged
  // £49/£99 rather than £10. Restoring the old expectation would silently re-price
  // every new customer, so change `LAUNCH_COHORT_ALLOWANCE` instead of this test.
  it("assigns the paid cohort on an empty ledger, because no launch places remain", async () => {
    h.authStore.servedClientCount.mockResolvedValue(0);
    await expect(resolveCohortForLead("lead_1")).resolves.toBe(PAID_COHORT);
    expect(h.leadStore.assignCohortIfUnset).toHaveBeenCalledWith(
      "lead_1",
      PAID_COHORT,
    );
  });

  // A concurrent request may have assigned first. The store's write is
  // conditional, so it returns whatever actually stuck — and that is what we use,
  // rather than the value this request computed.
  it("uses the value the store actually persisted, not the one it computed", async () => {
    h.authStore.servedClientCount.mockResolvedValue(LAUNCH_COHORT_ALLOWANCE);
    h.leadStore.assignCohortIfUnset.mockResolvedValue(LAUNCH_COHORT);
    await expect(resolveCohortForLead("lead_1")).resolves.toBe(LAUNCH_COHORT);
  });

  it("returns null when the count cannot be established, rather than guessing", async () => {
    // Failing closed: an unknown count must not resolve to the paid cohort, or an
    // outage would start charging people.
    h.authStore.servedClientCount.mockResolvedValue(null);
    await expect(resolveCohortForLead("lead_1")).resolves.toBeNull();
    expect(h.leadStore.assignCohortIfUnset).not.toHaveBeenCalled();
  });
});
