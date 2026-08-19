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

  it("assigns the launch cohort while fewer than the allowance have been served", async () => {
    h.authStore.servedClientCount.mockResolvedValue(
      LAUNCH_COHORT_ALLOWANCE - 1,
    );
    await expect(resolveCohortForLead("lead_1")).resolves.toBe(LAUNCH_COHORT);
    expect(h.leadStore.assignCohortIfUnset).toHaveBeenCalledWith(
      "lead_1",
      LAUNCH_COHORT,
    );
  });

  it("assigns the paid cohort once the allowance is surpassed", async () => {
    h.authStore.servedClientCount.mockResolvedValue(LAUNCH_COHORT_ALLOWANCE);
    await expect(resolveCohortForLead("lead_1")).resolves.toBe(PAID_COHORT);
    expect(h.leadStore.assignCohortIfUnset).toHaveBeenCalledWith(
      "lead_1",
      PAID_COHORT,
    );
  });

  it("assigns the launch cohort on an empty ledger — nobody served means nobody pays the bands", async () => {
    h.authStore.servedClientCount.mockResolvedValue(0);
    await expect(resolveCohortForLead("lead_1")).resolves.toBe(LAUNCH_COHORT);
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
