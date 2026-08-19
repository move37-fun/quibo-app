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
  FREE_CLIENT_ALLOWANCE,
  FREE_COHORT,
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

  it("never re-decides a First-20 lead, whatever the count says", async () => {
    h.leadStore.cohortFor.mockResolvedValue(FREE_COHORT);
    h.authStore.servedClientCount.mockResolvedValue(9_999);
    await expect(resolveCohortForLead("lead_1")).resolves.toBe(FREE_COHORT);
    expect(h.leadStore.assignCohortIfUnset).not.toHaveBeenCalled();
  });

  it("assigns the free cohort while fewer than the allowance have been served", async () => {
    h.authStore.servedClientCount.mockResolvedValue(FREE_CLIENT_ALLOWANCE - 1);
    await expect(resolveCohortForLead("lead_1")).resolves.toBe(FREE_COHORT);
    expect(h.leadStore.assignCohortIfUnset).toHaveBeenCalledWith(
      "lead_1",
      FREE_COHORT,
    );
  });

  // Crossing the allowance is permission, not the trigger: the promotion also needs
  // PAID_COHORT_ASSIGNMENT_ENABLED. Expressed against the live flag rather than
  // behind an `if`, so this keeps asserting something in both states — and inverts
  // by itself on the day that flag is flipped.
  it("assigns the paid cohort past the allowance only when the gate is open", async () => {
    const expected = PAID_COHORT_ASSIGNMENT_ENABLED ? PAID_COHORT : FREE_COHORT;
    h.authStore.servedClientCount.mockResolvedValue(FREE_CLIENT_ALLOWANCE);
    await expect(resolveCohortForLead("lead_1")).resolves.toBe(expected);
    expect(h.leadStore.assignCohortIfUnset).toHaveBeenCalledWith(
      "lead_1",
      expected,
    );
  });

  // The whole point of the gate: no served count reaches a charge on its own.
  it("never assigns the paid cohort while the gate is shut, however many are served", async () => {
    if (PAID_COHORT_ASSIGNMENT_ENABLED) return;
    for (const served of [FREE_CLIENT_ALLOWANCE, 9_999]) {
      h.authStore.servedClientCount.mockResolvedValue(served);
      await expect(resolveCohortForLead("lead_1")).resolves.toBe(FREE_COHORT);
    }
  });

  it("assigns free on an empty ledger — nobody served means nobody charged", async () => {
    h.authStore.servedClientCount.mockResolvedValue(0);
    await expect(resolveCohortForLead("lead_1")).resolves.toBe(FREE_COHORT);
  });

  // A concurrent request may have assigned first. The store's write is
  // conditional, so it returns whatever actually stuck — and that is what we use,
  // rather than the value this request computed.
  it("uses the value the store actually persisted, not the one it computed", async () => {
    h.authStore.servedClientCount.mockResolvedValue(FREE_CLIENT_ALLOWANCE);
    h.leadStore.assignCohortIfUnset.mockResolvedValue(FREE_COHORT);
    await expect(resolveCohortForLead("lead_1")).resolves.toBe(FREE_COHORT);
  });

  it("returns null when the count cannot be established, rather than guessing", async () => {
    // Failing closed: an unknown count must not resolve to the paid cohort, or an
    // outage would start charging people.
    h.authStore.servedClientCount.mockResolvedValue(null);
    await expect(resolveCohortForLead("lead_1")).resolves.toBeNull();
    expect(h.leadStore.assignCohortIfUnset).not.toHaveBeenCalled();
  });
});
