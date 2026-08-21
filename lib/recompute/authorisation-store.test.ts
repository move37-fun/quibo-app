/**
 * `latestForLead` is what the prepared return files from, so the two properties
 * under test are the ones that would produce a WRONG return rather than an
 * error: the newest authorisation must win (a superseded figure is one the
 * customer has already replaced), and an incomplete row must produce null
 * rather than a partially-zeroed set of boxes.
 */
import { describe, expect, it, vi } from "vitest";

// getAuthorisationStore() calls getServiceSupabase() internally rather than
// taking a client, so mocking it to null is what selects the in-memory store —
// the same pattern as lib/live-questions/store.test.ts.
vi.mock("@/lib/supabase/server", () => ({ getServiceSupabase: () => null }));

import { getAuthorisationStore, toRow } from "./authorisation-store";
import type { RecomputeResult } from "./types";

/** A minimal recompute result whose boxes are what we assert on. */
function result(box20: number): RecomputeResult {
  return resultWithBox25(box20, null);
}

/**
 * Same minimal result as `result`, but with box25 set explicitly — used to
 * assert box25 survives the snapshot (and that null never becomes 0) without
 * disturbing every other test's `result(box20)` call.
 */
function resultWithBox25(box20: number, box25: number | null): RecomputeResult {
  return {
    status: "final",
    outstandingCount: 0,
    expenses: {
      confirmedClaimsPence: box20 * 100,
      missingVehiclePence: 0,
      mileagePence: null,
      useOfHomePence: null,
      totalPence: box20 * 100,
      withheld: [],
    },
    boxes: {
      box9: 30_000,
      box10: null,
      box20,
      box21: 30_000 - box20,
      box25,
      box24_1: null,
      box28: 30_000 - box20,
      box31: 30_000 - box20,
      box38: 6_000,
    },
    taxDuePence: 100_000,
    overpaidPence: 500_000,
    // Not part of what this file asserts — the store snapshots the BOXES — but
    // required on RecomputeResult since the cash-basis disposal question landed.
    withheldDisposalPence: null,
    withheldDisposalReason: null,
    declaredCisMaterialsPence: null,
    capitalAllowancePence: 0,
    capitalAllowances: [],
  };
}

function save(leadId: string, box20: number) {
  return getAuthorisationStore().saveAuthorisation({
    leadId,
    profileId: "p-1",
    taxYear: "2025/26",
    taxRegion: "rest_of_uk",
    result: result(box20),
    claimCount: 3,
    acknowledgedFlagCodes: [],
  });
}

describe("latestForLead", () => {
  it("returns null for a lead that has never authorised", async () => {
    expect(await getAuthorisationStore().latestForLead("nobody")).toBeNull();
  });

  it("projects the stored boxes, tax year and region", async () => {
    await save("lead-1", 5_000);

    expect(await getAuthorisationStore().latestForLead("lead-1")).toEqual({
      taxYear: "2025/26",
      taxRegion: "rest_of_uk",
      box9: 30_000,
      box20: 5_000,
      // No car in this fixture — null, not 0. See the box25 tests below.
      box25: null,
      box24_1: null,
      box38: 6_000,
    });
  });

  // Box 25 must survive the round trip through BOTH implementations' write
  // path (toRow) and read projection (toAuthorisedFigures) — not just one,
  // since a figure written but not read back is silently lost.
  it("snapshots box 25 so the PDF cannot lose the allowance", async () => {
    const row = toRow({
      leadId: "lead-5",
      profileId: "p-1",
      taxYear: "2025/26",
      taxRegion: "rest_of_uk",
      result: resultWithBox25(5_000, 1_200),
      claimCount: 3,
      acknowledgedFlagCodes: [],
    });
    expect(row.box25).toBe(1_200);

    await getAuthorisationStore().saveAuthorisation({
      leadId: "lead-5",
      profileId: "p-1",
      taxYear: "2025/26",
      taxRegion: "rest_of_uk",
      result: resultWithBox25(5_000, 1_200),
      claimCount: 3,
      acknowledgedFlagCodes: [],
    });
    const latest = await getAuthorisationStore().latestForLead("lead-5");
    expect(latest?.box25).toBe(1_200);
  });

  it("carries a null box 25 through as null, never as zero", async () => {
    const row = toRow({
      leadId: "lead-6",
      profileId: "p-1",
      taxYear: "2025/26",
      taxRegion: "rest_of_uk",
      result: resultWithBox25(5_000, null),
      claimCount: 3,
      acknowledgedFlagCodes: [],
    });
    expect(row.box25).toBeNull();

    await getAuthorisationStore().saveAuthorisation({
      leadId: "lead-6",
      profileId: "p-1",
      taxYear: "2025/26",
      taxRegion: "rest_of_uk",
      result: resultWithBox25(5_000, null),
      claimCount: 3,
      acknowledgedFlagCodes: [],
    });
    const latest = await getAuthorisationStore().latestForLead("lead-6");
    expect(latest?.box25).toBeNull();
  });

  // The table is append-only, so re-authorising ADDS a row. Reading an older
  // one would prepare a return from a figure the customer has superseded.
  it("returns the newest authorisation when a lead has re-authorised", async () => {
    await save("lead-2", 4_000);
    await save("lead-2", 9_500);

    const latest = await getAuthorisationStore().latestForLead("lead-2");
    expect(latest?.box20).toBe(9_500);
  });

  it("does not confuse one lead's authorisation with another's", async () => {
    await save("lead-3", 1_111);
    await save("lead-4", 2_222);

    expect((await getAuthorisationStore().latestForLead("lead-3"))?.box20).toBe(
      1_111,
    );
    expect((await getAuthorisationStore().latestForLead("lead-4"))?.box20).toBe(
      2_222,
    );
  });
});
