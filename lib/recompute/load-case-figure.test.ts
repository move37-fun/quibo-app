/**
 * `loadCaseFigure` assembles the five inputs `caseFigureFrom` derives a paid
 * figure from, so every one of its decisions is a money decision.
 *
 * What is tested here is exactly the set of choices this module makes and
 * `caseFigureFrom` does not: which failures refuse, which do not, who owns the
 * per-person artefacts, and which answers reach the derivation.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Answer } from "@/lib/live-questions/types";

const state = vi.hoisted(() => ({
  context: { taxYear: "2025/26", taxRegion: "rest_of_uk" } as {
    taxYear: string | null;
    taxRegion: string | null;
  } | null,
  answers: [] as unknown[],
  scopes: new Map<string, string | null>() as Map<string, string | null> | null,
  proposals: { kind: "none" } as { kind: string; proposals?: unknown[] },
}));

const listMethodLocks = vi.hoisted(() => vi.fn(async () => []));
const listVehicles = vi.hoisted(() => vi.fn(async () => []));

vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({ taxContextFor: async () => state.context }),
}));
vi.mock("@/lib/live-questions/store", () => ({
  getLiveQuestionStore: () => ({
    listAnswers: async () => state.answers,
    listMethodLocks,
    listVehicles,
    listAnswerScopes: async () => state.scopes,
  }),
}));
vi.mock("@/lib/live-questions/case-proposals", () => ({
  loadCaseProposals: async () => state.proposals,
}));

/**
 * Spied rather than run: this module's job is WHAT it hands over, and the
 * derivation itself is tested exhaustively in case-figures.test.ts.
 */
const caseFigureFrom = vi.hoisted(() =>
  vi.fn(() => ({ kind: "ready" }) as never),
);
vi.mock("./case-figures", () => ({ caseFigureFrom }));

import { loadCaseFigure } from "./load-case-figure";

beforeEach(() => {
  state.context = { taxYear: "2025/26", taxRegion: "rest_of_uk" };
  state.answers = [];
  state.scopes = new Map();
  state.proposals = { kind: "none" };
  caseFigureFrom.mockClear();
  listMethodLocks.mockClear();
  listVehicles.mockClear();
});

describe("loadCaseFigure — what refuses", () => {
  it("refuses a lead with no tax year rather than guessing one", async () => {
    // A subbie can be claiming four years back and the year is never shown on
    // screen, so a guess would stamp the wrong year onto the figure and onto
    // the authorisation snapshot taken from it.
    state.context = { taxYear: null, taxRegion: "rest_of_uk" };

    await expect(loadCaseFigure("lead-1")).resolves.toEqual({
      kind: "unreadable",
    });
    expect(caseFigureFrom).not.toHaveBeenCalled();
  });

  it("refuses an unknown lead the same way", async () => {
    state.context = null;
    await expect(loadCaseFigure("lead-1")).resolves.toEqual({
      kind: "unreadable",
    });
  });

  it("refuses when the answer scopes could not be read", async () => {
    // ⛔ NULL IS NOT "these answers have no scope". Reading it that way applies
    // every stored answer as still current and re-asks nothing a later upload
    // widened, on the surface that then takes money for the result.
    state.scopes = null;

    await expect(loadCaseFigure("lead-1")).resolves.toEqual({
      kind: "unreadable",
    });
    expect(caseFigureFrom).not.toHaveBeenCalled();
  });

  it("refuses when the proposals could not be read", async () => {
    // A figure computed with no proposals omits every bank-derived expense,
    // which RAISES taxable profit and LOWERS the refund, invisibly.
    state.proposals = { kind: "unavailable" };

    await expect(loadCaseFigure("lead-1")).resolves.toEqual({
      kind: "unreadable",
    });
    expect(caseFigureFrom).not.toHaveBeenCalled();
  });

  it("reports a still-processing case as ITS OWN state, not as an outage", async () => {
    // The two need different sentences on screen: this one clears on its own
    // once the categorise pass runs, and telling the subbie something went
    // wrong would be false about their case.
    state.proposals = { kind: "awaiting_processing" };

    await expect(loadCaseFigure("lead-1")).resolves.toEqual({
      kind: "awaiting_processing",
    });
    expect(caseFigureFrom).not.toHaveBeenCalled();
  });
});

describe("loadCaseFigure — what does NOT refuse", () => {
  it("derives a figure for a case with no statements at all", async () => {
    // ⛔ `none` MUST NOT REFUSE. A labour-only subbie who uploaded nothing is
    // entitled to a return with no bank-derived expenses, and guarding on
    // `kind !== "ready"` here would be exactly backwards.
    state.proposals = { kind: "none" };

    const loaded = await loadCaseFigure("lead-1");

    expect(loaded.kind).toBe("figure");
    expect(caseFigureFrom).toHaveBeenCalledWith(
      expect.objectContaining({ proposals: [] }),
    );
  });
});

describe("loadCaseFigure — what it hands over", () => {
  it("passes the lead's OWN tax year and region, unresolved", async () => {
    // The null-region fallback lives inside `caseFigureFrom` so every caller
    // resolves an absent region identically. Resolving it here would be a
    // second copy of the rule, free to drift.
    state.context = { taxYear: "2025/26", taxRegion: null };

    await loadCaseFigure("lead-1");

    expect(caseFigureFrom).toHaveBeenCalledWith(
      expect.objectContaining({ taxYear: "2025/26", region: null }),
    );
  });

  it("reads the per-person artefacts as the LEAD's, never a profile's", async () => {
    // ⛔ A token proves the CASE, never the PERSON. Resolving a profile from the
    // lead's never-verified email would put one subbie's permanent method lock
    // on a stranger's profile whenever an address was mistyped at capture.
    await loadCaseFigure("lead-1");

    expect(listMethodLocks).toHaveBeenCalledWith({
      kind: "lead",
      leadId: "lead-1",
    });
    expect(listVehicles).toHaveBeenCalledWith({
      kind: "lead",
      leadId: "lead-1",
    });
  });

  it("drops an answer a later upload has outgrown before anything is derived", async () => {
    // ⚠️ THE FILTER IS THE POINT. A subbie answers a merchant group, then
    // uploads another statement that adds lines to it; over UNFILTERED answers
    // the group still reads as answered, so the old "All for work" is applied
    // to the widened group and the refund grows with nothing on screen to say
    // so. Every figure involved is real, so it reconciles perfectly.
    const stale = {
      questionId: "confirm_group:screwfix",
      value: "all_work",
    } as unknown as Answer;
    state.answers = [stale];
    // A scope digest that no longer matches the group's current lines.
    state.scopes = new Map([
      ["confirm_group:screwfix", "digest-from-last-week"],
    ]);
    state.proposals = {
      kind: "ready",
      proposals: [
        {
          group: {
            merchantKey: "screwfix",
            exampleDescription: "SCREWFIX",
            totalPence: 1000,
            lines: [
              {
                id: "line-new",
                descriptionRaw: "SCREWFIX",
                datedOn: "2025-06-01",
                amountPence: 1000,
              },
            ],
          },
        },
      ],
    };

    await loadCaseFigure("lead-1");

    const [input] = caseFigureFrom.mock.calls[0] as unknown as [
      { scopedAnswers: readonly Answer[] },
    ];
    expect(input.scopedAnswers).toEqual([]);
  });
});
