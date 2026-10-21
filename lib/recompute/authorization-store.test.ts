/**
 * `latestForLead` is what the prepared return files from, so the two properties
 * under test are the ones that would produce a WRONG return rather than an
 * error: the newest authorisation must win (a superseded figure is one the
 * customer has already replaced), and an incomplete row must produce null
 * rather than a partially-zeroed set of boxes.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

// getAuthorizationStore() calls getServiceSupabase() internally rather than
// taking a client, so mocking it to null is what selects the in-memory store —
// the same pattern as lib/live-questions/store.test.ts.
vi.mock("@/lib/supabase/server", () => ({ getServiceSupabase: () => null }));

import {
  demoAnswers,
  demoApplied,
  demoResult,
} from "@/app/dev/return-preview/fixture";
import { buildCalculationBreakdown } from "@/lib/filing/calculation-breakdown";
import {
  getAuthorizationStore,
  type SaveAuthorizationInput,
  SupabaseAuthorizationStore,
  toRow,
} from "./authorization-store";
import type { RecomputeResult } from "./types";

it("returns the exact authorization ID and retrieves its frozen figures after another save", async () => {
  const store = getAuthorizationStore();
  expect(typeof store.saveAuthorizationRecord).toBe("function");
  const input: SaveAuthorizationInput = {
    leadId: "paid-exact-original",
    profileId: null,
    taxYear: "2025/26",
    taxRegion: "rest_of_uk",
    result: result(5000),
    claimCount: 1,
    acknowledgedFlagCodes: [],
    dispositionRevision: 0,
    documentRemovalRevision: 0,
    preparedArtifactId: "original-artifact",
  };
  const saved = await store.saveAuthorizationRecord(input);
  if (!saved || saved === "stale_documents")
    throw new Error("Fixture authorization missing");
  await store.saveAuthorization({
    ...input,
    result: result(9000),
    preparedArtifactId: "later-artifact",
  });
  expect(await store.recordById(saved.id, input.leadId)).toMatchObject({
    id: saved.id,
    figures: { box20: 5000 },
    artifactId: "original-artifact",
  });
  expect(await store.recordById(saved.id, "foreign")).toBeNull();
});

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
      manualCostsPence: 0,
      manualCosts: [],
      missingVehiclePence: 0,
      mileagePence: null,

      totalPence: box20 * 100,
      withheld: [],
    },
    boxes: {
      box9: 30_000,
      box10: null,
      box20,
      box21: 30_000 - box20,
      box22: box20 > 30_000 ? box20 - 30_000 : null,
      box25,
      box24_1: null,
      box28: 30_000 - box20,
      box31: 30_000 - box20,
      box32:
        box20 + (box25 ?? 0) > 30_000 ? box20 + (box25 ?? 0) - 30_000 : null,
      box38: 6_000,
    },
    taxDuePence: 100_000,
    overpaidPence: 500_000,
    declaredCisMaterialsPence: null,
    capitalAllowancePence: 0,
    capitalAllowances: [],
  };
}

function save(leadId: string, box20: number) {
  return getAuthorizationStore().saveAuthorization({
    leadId,
    profileId: "p-1",
    taxYear: "2025/26",
    taxRegion: "rest_of_uk",
    result: result(box20),
    claimCount: 3,
    acknowledgedFlagCodes: [],
    dispositionRevision: 0,
    documentRemovalRevision: 0,
  });
}

describe("latestForLead", () => {
  it("snapshots the customer-entered component and its itemisation", () => {
    const manual = [
      {
        id: "8144c76d-b41b-4494-8142-61891d95ef3f",
        label: "Insurance",
        group: "professional_fees",
        category: "professional_fees",
        month: "2025-09",
        workPence: 12_000,
      },
    ] as const;
    const base = result(5_120);
    const row = toRow({
      leadId: "manual-lead",
      profileId: "p-1",
      taxYear: "2025/26",
      taxRegion: "rest_of_uk",
      result: {
        ...base,
        expenses: {
          ...base.expenses,
          manualCostsPence: 12_000,
          manualCosts: manual,
        },
      },
      claimCount: 3,
      acknowledgedFlagCodes: [],
      dispositionRevision: 0,
      documentRemovalRevision: 0,
    });
    expect(row.expenses).toMatchObject({
      manualCostsPence: 12_000,
      manualCosts: manual,
    });
    expect(row.box20).toBe(5_120);
  });
  it("returns null for a lead that has never authorised", async () => {
    expect(await getAuthorizationStore().latestForLead("nobody")).toBeNull();
  });

  it("projects the stored boxes, tax year and region", async () => {
    await save("lead-1", 5_000);

    expect(await getAuthorizationStore().latestForLead("lead-1")).toEqual({
      taxYear: "2025/26",
      taxRegion: "rest_of_uk",
      box9: 30_000,
      box10: 0,
      answerSummary: [],
      taxDuePence: 100_000,
      overpaidPence: 500_000,
      box20: 5_000,
      // No car in this fixture — null, not 0. See the box25 tests below.
      box25: null,
      box24_1: null,
      box38: 6_000,
    });
  });

  // Box 25 must survive the round trip through BOTH implementations' write
  // path (toRow) and read projection (toAuthorizedFigures) — not just one,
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
      dispositionRevision: 0,
      documentRemovalRevision: 0,
    });
    expect(row.box25).toBe(1_200);

    await getAuthorizationStore().saveAuthorization({
      leadId: "lead-5",
      profileId: "p-1",
      taxYear: "2025/26",
      taxRegion: "rest_of_uk",
      result: resultWithBox25(5_000, 1_200),
      claimCount: 3,
      acknowledgedFlagCodes: [],
      dispositionRevision: 0,
      documentRemovalRevision: 0,
    });
    const latest = await getAuthorizationStore().latestForLead("lead-5");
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
      dispositionRevision: 0,
      documentRemovalRevision: 0,
    });
    expect(row.box25).toBeNull();

    await getAuthorizationStore().saveAuthorization({
      leadId: "lead-6",
      profileId: "p-1",
      taxYear: "2025/26",
      taxRegion: "rest_of_uk",
      result: resultWithBox25(5_000, null),
      claimCount: 3,
      acknowledgedFlagCodes: [],
      dispositionRevision: 0,
      documentRemovalRevision: 0,
    });
    const latest = await getAuthorizationStore().latestForLead("lead-6");
    expect(latest?.box25).toBeNull();
  });

  // The table is append-only, so re-authorising ADDS a row. Reading an older
  // one would prepare a return from a figure the customer has superseded.
  it("returns the newest authorisation when a lead has re-authorised", async () => {
    await save("lead-2", 4_000);
    await save("lead-2", 9_500);

    const latest = await getAuthorizationStore().latestForLead("lead-2");
    expect(latest?.box20).toBe(9_500);
  });

  it("does not confuse one lead's authorisation with another's", async () => {
    await save("lead-3", 1_111);
    await save("lead-4", 2_222);

    expect((await getAuthorizationStore().latestForLead("lead-3"))?.box20).toBe(
      1_111,
    );
    expect((await getAuthorizationStore().latestForLead("lead-4"))?.box20).toBe(
      2_222,
    );
  });
});

/**
 * A minimal, valid save input, spread and overridden per test. Only
 * `profileId` varies across the cases below.
 */
const baseInput: SaveAuthorizationInput = {
  leadId: "lead-1",
  profileId: "p-1",
  taxYear: "2025/26",
  taxRegion: "rest_of_uk",
  result: result(5_000),
  claimCount: 3,
  acknowledgedFlagCodes: [],
  dispositionRevision: 0,
  documentRemovalRevision: 0,
};

it("keeps purchased detail immutable through writes and reads", async () => {
  const detail = buildCalculationBreakdown(
    demoResult,
    "rest_of_uk",
    "2025/26",
    demoAnswers,
    demoApplied,
  );
  const input = {
    ...baseInput,
    leadId: "detail-immutable",
    calculationBreakdown: detail,
  };
  await getAuthorizationStore().saveAuthorization(input);
  detail.rows[0].label = "MUTATED INPUT";
  const first = await getAuthorizationStore().latestForLead(input.leadId);
  expect(first?.calculationBreakdown?.rows[0].label).not.toBe("MUTATED INPUT");
  if (!first?.calculationBreakdown) throw new Error("Missing saved detail");
  first.calculationBreakdown.rows[0].label = "MUTATED READ";
  expect(
    (await getAuthorizationStore().latestForLead(input.leadId))
      ?.calculationBreakdown?.rows[0].label,
  ).not.toBe("MUTATED READ");
});

it("writes the versioned explanation alongside its financial snapshot", async () => {
  const detail = buildCalculationBreakdown(
    demoResult,
    "rest_of_uk",
    "2025/26",
    demoAnswers,
    demoApplied,
  );
  const inserted: Record<string, unknown>[] = [];
  await new SupabaseAuthorizationStore(
    fakeClient((row) => inserted.push(row)),
  ).saveAuthorization({ ...baseInput, calculationBreakdown: detail });
  expect(inserted[0].calculation_breakdown).toEqual(detail);
});

it.each([
  null,
  undefined,
  { version: 2, rows: [] },
  { version: 1, rows: [{ id: "incomplete" }] },
])(
  "distinguishes absent historical detail from corrupted present data: %j",
  async (detail) => {
    const row = { ...toRow(baseInput), calculation_breakdown: detail };
    const query = {
      select: vi.fn(() => query),
      eq: () => query,
      order: () => query,
      limit: () => query,
      maybeSingle: async () => ({ data: row, error: null }),
    };
    const store = new SupabaseAuthorizationStore({
      from: () => query,
    } as unknown as SupabaseClient);
    const saved = await store.latestForLead("lead-1");
    if (detail === null) expect(saved?.box20).toBe(5000);
    else expect(saved).toBeNull();
    expect(query.select).toHaveBeenCalledWith(
      expect.stringContaining("calculation_breakdown"),
    );
  },
);

/**
 * A fake Supabase client that records the ACTUAL insert payload rather than
 * merely that insert was called — this repo's fakes have discarded column
 * names three times, and a fake that only records "insert happened" would
 * pass against a wrong `toRow` implementation.
 */
function fakeClient(
  onInsert: (row: Record<string, unknown>) => void,
): SupabaseClient {
  return {
    from: () => ({
      insert: (row: Record<string, unknown>) => {
        onInsert(row);
        return { error: null };
      },
    }),
  } as unknown as SupabaseClient;
}

it("keeps historical downloads readable before the new column is deployed", async () => {
  let hasDetail = false;
  const query = {
    select: (columns: string) => {
      hasDetail = columns.includes("calculation_breakdown");
      return query;
    },
    eq: () => query,
    order: () => query,
    limit: () => query,
    maybeSingle: async () =>
      hasDetail
        ? {
            data: null,
            error: {
              code: "42703",
              message: "column calculation_breakdown does not exist",
            },
          }
        : { data: toRow(baseInput), error: null },
  };
  const store = new SupabaseAuthorizationStore({
    from: () => query,
  } as unknown as SupabaseClient);
  expect((await store.latestForLead("lead-1"))?.box20).toBe(5000);
});

describe("SupabaseAuthorizationStore.saveAuthorization", () => {
  it("writes profile_id NULL when the token-holder authorised", async () => {
    const inserted: Record<string, unknown>[] = [];
    const client = fakeClient((row) => inserted.push(row));
    const store = new SupabaseAuthorizationStore(client);

    await store.saveAuthorization({
      ...baseInput,
      profileId: null,
    });

    expect(inserted).toHaveLength(1);
    // Explicitly null, not absent: an absent key would take the column's
    // default, and there is none.
    expect(inserted[0]).toHaveProperty("profile_id", null);
    expect(inserted[0]).toHaveProperty("document_removal_revision", 0);
  });

  it("reports a document revision conflict separately from a storage failure", async () => {
    const client = {
      from: () => ({
        insert: async () => ({
          error: {
            code: "P0001",
            message: "return authorization document revision is stale",
          },
        }),
      }),
    } as unknown as SupabaseClient;
    const store = new SupabaseAuthorizationStore(client);
    await expect(store.saveAuthorization(baseInput)).resolves.toBe(
      "stale_documents",
    );
  });
});

describe("SupabaseAuthorizationStore.documentRemovalRevision", () => {
  it("counts the lead's removals before figure assembly", async () => {
    const client = {
      from: (table: string) => {
        expect(table).toBe("customer_document_removals");
        return {
          select: (_columns: string, options: unknown) => {
            expect(options).toEqual({ count: "exact", head: true });
            return {
              eq: async (column: string, leadId: string) => {
                expect([column, leadId]).toEqual(["lead_id", "lead-1"]);
                return { count: 2, error: null };
              },
            };
          },
        };
      },
    } as unknown as SupabaseClient;
    await expect(
      new SupabaseAuthorizationStore(client).documentRemovalRevision("lead-1"),
    ).resolves.toBe(2);
  });
});

function statusClient(result: {
  data: { id: string } | null;
  error: { message: string } | null;
}): SupabaseClient {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          limit: () => ({
            maybeSingle: async () => result,
          }),
        }),
      }),
    }),
  } as unknown as SupabaseClient;
}

describe("SupabaseAuthorizationStore.authorizationStatus", () => {
  it.each([
    [{ data: { id: "auth-1" }, error: null }, "present"],
    [{ data: null, error: null }, "absent"],
  ] as const)("keeps row presence distinct", async (result, expected) => {
    const store = new SupabaseAuthorizationStore(statusClient(result));
    await expect(store.authorizationStatus("lead-1")).resolves.toBe(expected);
  });

  it("reports a failed read as unavailable", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const store = new SupabaseAuthorizationStore(
      statusClient({ data: null, error: { message: "offline" } }),
    );
    await expect(store.authorizationStatus("lead-1")).resolves.toBe(
      "unavailable",
    );
  });
});
