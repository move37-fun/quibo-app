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

  // THE CASE THAT ENDS THE £10, and the one worth stating as a scenario rather than
  // as arithmetic: the launch offer closed on 29 Aug 2026 with only ONE client ever
  // served, far short of the original 20. So the bug this pins is specifically a NEW
  // lead arriving at a LOW served count and still being handed the £10 — which is
  // what happened while the allowance was 20 and the promotion gate shut.
  it("assigns the paid cohort to a new lead at today's served count, not the £10", async () => {
    h.authStore.servedClientCount.mockResolvedValue(1);
    await expect(resolveCohortForLead("lead_1")).resolves.toBe(PAID_COHORT);
    expect(h.leadStore.assignCohortIfUnset).toHaveBeenCalledWith(
      "lead_1",
      PAID_COHORT,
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

  // ⚠️ INVERTED 29 AUG 2026. Previously "assigns the launch cohort on an empty ledger
  // — nobody served means nobody pays the bands", which is the assumption the £10
  // rested on. Closing the launch offer severs price from the ledger entirely: an
  // empty ledger is no longer a reason to discount, it is just a count of nobody.
  it("assigns the paid cohort on an empty ledger — the ledger no longer sets the price", async () => {
    h.authStore.servedClientCount.mockResolvedValue(0);
    await expect(resolveCohortForLead("lead_1")).resolves.toBe(PAID_COHORT);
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
