import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";

// getLiveQuestionStore() calls getServiceSupabase() internally (not injected),
// so mock the module to hand it a fake client per test — same pattern as
// lib/bank-statements/parsed-store.test.ts / lib/content/store.test.ts. This
// mock is file-scoped but harmless to the in-memory-store tests below, which
// never call getLiveQuestionStore() or getServiceSupabase().
vi.mock("@/lib/supabase/server", () => ({ getServiceSupabase: vi.fn() }));

import { getServiceSupabase } from "@/lib/supabase/server";
import { createInMemoryLiveQuestionStore, getLiveQuestionStore } from "./store";

const mockGetClient = vi.mocked(getServiceSupabase);

describe("the in-memory store", () => {
  it("returns only the latest answer per question", async () => {
    // Append-only storage means re-answering adds a row. Anything that reads
    // ALL rows would apply a superseded answer alongside the current one.
    const store = createInMemoryLiveQuestionStore();
    await store.saveAnswer({
      leadId: "lead-1",
      profileId: "p-1",
      taxYear: "2025/26",
      answer: {
        questionId: "place_unknown:acme",
        kind: "place_unknown",
        category: "materials",
      },
    });
    await store.saveAnswer({
      leadId: "lead-1",
      profileId: "p-1",
      taxYear: "2025/26",
      answer: {
        questionId: "place_unknown:acme",
        kind: "place_unknown",
        category: "tools_and_equipment",
      },
    });
    const answers = await store.listAnswers("lead-1");
    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatchObject({ category: "tools_and_equipment" });
  });

  it("keeps answers to different questions, and different leads, separate", async () => {
    const store = createInMemoryLiveQuestionStore();
    await store.saveAnswer({
      leadId: "lead-1",
      profileId: "p-1",
      taxYear: "2025/26",
      answer: {
        questionId: "place_unknown:acme",
        kind: "place_unknown",
        category: "materials",
      },
    });
    await store.saveAnswer({
      leadId: "lead-1",
      profileId: "p-1",
      taxYear: "2025/26",
      answer: {
        questionId: "cash_withdrawal:acme",
        kind: "cash_withdrawal",
        category: "materials",
        spentPence: 500,
      },
    });
    await store.saveAnswer({
      leadId: "lead-2",
      profileId: "p-2",
      taxYear: "2025/26",
      answer: {
        questionId: "place_unknown:acme",
        kind: "place_unknown",
        category: "tools_and_equipment",
      },
    });

    const lead1Answers = await store.listAnswers("lead-1");
    expect(lead1Answers).toHaveLength(2);

    const lead2Answers = await store.listAnswers("lead-2");
    expect(lead2Answers).toHaveLength(1);
  });

  it("returns an empty array for a lead with no answers", async () => {
    const store = createInMemoryLiveQuestionStore();
    expect(await store.listAnswers("lead-none")).toEqual([]);
  });

  it("returns null for a profile with no method lock", async () => {
    const store = createInMemoryLiveQuestionStore();
    expect(await store.getMethodLock("p-none")).toBeNull();
  });

  it("returns the FIRST-chosen method lock, not the latest", async () => {
    // The lock is the original choice; a subbie switching methods must not be
    // able to silently override it by writing a later row.
    const store = createInMemoryLiveQuestionStore();
    await store.saveMethodLock("p-1", {
      method: "mileage",
      chosenAt: "2025-06-01T00:00:00.000Z",
      firstTaxYear: "2025/26",
    });
    await store.saveMethodLock("p-1", {
      method: "actuals",
      chosenAt: "2026-06-01T00:00:00.000Z",
      firstTaxYear: "2026/27",
    });

    const lock = await store.getMethodLock("p-1");
    expect(lock).toMatchObject({ method: "mileage", firstTaxYear: "2025/26" });
  });

  it("returns the earliest-chosenAt lock even when rows are saved OUT of chronological order", async () => {
    // chosenAt is caller-supplied (a backfill, a retried request, an import
    // script can save it out of order) — unlike answeredAt above, which this
    // stub stamps itself at push time. Push order therefore cannot be trusted
    // as a stand-in for chosenAt order; this pins that the earliest chosenAt
    // wins regardless of which row was saved first.
    const store = createInMemoryLiveQuestionStore();
    await store.saveMethodLock("p-1", {
      method: "actuals",
      chosenAt: "2026-06-01T00:00:00.000Z", // pushed FIRST, chosen LATER
      firstTaxYear: "2026/27",
    });
    await store.saveMethodLock("p-1", {
      method: "mileage",
      chosenAt: "2025-06-01T00:00:00.000Z", // pushed SECOND, chosen EARLIER
      firstTaxYear: "2025/26",
    });

    const lock = await store.getMethodLock("p-1");
    expect(lock).toMatchObject({ method: "mileage", firstTaxYear: "2025/26" });
  });
});

/**
 * Minimal fake covering the select→eq→order→order chain listAnswers uses.
 * `chain` is a REAL Promise (not an object with a hand-written `then`
 * property, which biome's noThenProperty rule flags) so `.order()` can be
 * chained twice — once for `answered_at`, once for the `seq` tie-break — and
 * still be awaited directly, mirroring the real PostgrestFilterBuilder.
 */
function fakeAnswersClient(result: {
  data: unknown;
  error: { message: string } | null;
}): SupabaseClient {
  const chain = Object.assign(Promise.resolve(result), {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
  });
  return { from: () => chain } as unknown as SupabaseClient;
}

/** Minimal fake covering the select→eq→order→limit→maybeSingle chain getMethodLock uses. */
function fakeLockClient(result: {
  data: unknown;
  error: { message: string } | null;
}): SupabaseClient {
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    limit: () => chain,
    maybeSingle: () => Promise.resolve(result),
  };
  return { from: () => chain } as unknown as SupabaseClient;
}

describe("the Supabase-backed store (mocked client, no live database)", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  describe("listAnswers", () => {
    it("collapses newest-first rows to one per question_id", async () => {
      // Rows arrive pre-sorted `answered_at desc, seq desc` (the query's own
      // order) — the superseded "materials" row for the same question_id
      // must not survive alongside the current "tools_and_equipment" one.
      mockGetClient.mockReturnValue(
        fakeAnswersClient({
          data: [
            {
              question_id: "place_unknown:acme",
              answer: {
                questionId: "place_unknown:acme",
                kind: "place_unknown",
                category: "tools_and_equipment",
              },
              answered_at: "2026-08-10T09:00:00.000Z",
            },
            {
              question_id: "place_unknown:acme",
              answer: {
                questionId: "place_unknown:acme",
                kind: "place_unknown",
                category: "materials",
              },
              answered_at: "2026-08-10T08:00:00.000Z",
            },
            {
              // Different question_id, and a deliberately DIFFERENT category
              // ("travel_and_subsistence") from either place_unknown row, so
              // the "keep the survivor" assertion below can't pass by
              // accident on a coincidental category match.
              question_id: "cash_withdrawal:acme",
              answer: {
                questionId: "cash_withdrawal:acme",
                kind: "cash_withdrawal",
                category: "travel_and_subsistence",
                spentPence: 500,
              },
              answered_at: "2026-08-10T08:30:00.000Z",
            },
          ],
          error: null,
        }),
      );

      const answers = await getLiveQuestionStore().listAnswers("lead-1");

      expect(answers).toHaveLength(2);
      expect(answers).toContainEqual(
        expect.objectContaining({ category: "tools_and_equipment" }),
      );
      expect(answers).not.toContainEqual(
        expect.objectContaining({ category: "materials" }),
      );
    });

    it("returns [] (not throwing) when the query errors", async () => {
      mockGetClient.mockReturnValue(
        fakeAnswersClient({
          data: null,
          error: { message: "JWT expired" },
        }),
      );

      await expect(
        getLiveQuestionStore().listAnswers("lead-1"),
      ).resolves.toEqual([]);
    });
  });

  describe("getMethodLock", () => {
    it("returns the earliest-chosen_at row, not the latest", async () => {
      // The query itself orders `chosen_at asc, limit 1` — this only proves
      // the ROW getMethodLock maps is the one the mocked chain hands back,
      // which is the earliest one by construction of the fake result.
      mockGetClient.mockReturnValue(
        fakeLockClient({
          data: {
            method: "mileage",
            first_tax_year: "2025/26",
            chosen_at: "2025-06-01T00:00:00.000Z",
          },
          error: null,
        }),
      );

      const lock = await getLiveQuestionStore().getMethodLock("p-1");

      expect(lock).toEqual({
        method: "mileage",
        firstTaxYear: "2025/26",
        chosenAt: "2025-06-01T00:00:00.000Z",
      });
    });

    it("returns null when no lock row exists", async () => {
      mockGetClient.mockReturnValue(
        fakeLockClient({ data: null, error: null }),
      );

      await expect(
        getLiveQuestionStore().getMethodLock("p-1"),
      ).resolves.toBeNull();
    });

    it("returns null (not throwing) when the query errors", async () => {
      mockGetClient.mockReturnValue(
        fakeLockClient({
          data: null,
          error: { message: "permission denied" },
        }),
      );

      await expect(
        getLiveQuestionStore().getMethodLock("p-1"),
      ).resolves.toBeNull();
    });
  });
});
