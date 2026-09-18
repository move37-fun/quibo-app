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
/**
 * Spied, not stubbed. Whether the lead row is read AT ALL is the difference
 * between a session caller recomputing against the case it authorises and
 * recomputing against a second, independently readable source.
 */
const taxContextFor = vi.hoisted(() => vi.fn(async (_leadId: string) => null));

vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({
    taxContextFor: async (leadId: string) => {
      await taxContextFor(leadId);
      return state.context;
    },
  }),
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

import { type CaseFigureSubject, loadCaseFigure } from "./load-case-figure";

/** The upload-link caller: lead-scoped artefacts, tax context off the lead row. */
const TOKEN_SUBJECT: CaseFigureSubject = { kind: "lead", leadId: "lead-1" };

/**
 * The signed-in caller, with its adoptable case already resolved.
 *
 * The year and region here are DELIBERATELY different from `state.context`, so
 * a test asserting which of the two reached `caseFigureFrom` cannot pass by
 * coincidence.
 */
const SESSION_SUBJECT: CaseFigureSubject = {
  kind: "profile",
  leadId: "lead-1",
  profileId: "profile-9",
  taxYear: "2024/25",
  taxRegion: "scotland",
};

beforeEach(() => {
  state.context = { taxYear: "2025/26", taxRegion: "rest_of_uk" };
  state.answers = [];
  state.scopes = new Map();
  state.proposals = { kind: "none" };
  caseFigureFrom.mockClear();
  listMethodLocks.mockClear();
  listVehicles.mockClear();
  taxContextFor.mockClear();
});

describe("loadCaseFigure — what refuses", () => {
  it("refuses a lead with no tax year rather than guessing one", async () => {
    // A subbie can be claiming four years back and the year is never shown on
    // screen, so a guess would stamp the wrong year onto the figure and onto
    // the authorisation snapshot taken from it.
    state.context = { taxYear: null, taxRegion: "rest_of_uk" };

    await expect(loadCaseFigure(TOKEN_SUBJECT)).resolves.toEqual({
      kind: "unreadable",
    });
    expect(caseFigureFrom).not.toHaveBeenCalled();
  });

  it("refuses an unknown lead the same way", async () => {
    state.context = null;
    await expect(loadCaseFigure(TOKEN_SUBJECT)).resolves.toEqual({
      kind: "unreadable",
    });
  });

  it("refuses when the answer scopes could not be read", async () => {
    // ⛔ NULL IS NOT "these answers have no scope". Reading it that way applies
    // every stored answer as still current and re-asks nothing a later upload
    // widened, on the surface that then takes money for the result.
    state.scopes = null;

    await expect(loadCaseFigure(TOKEN_SUBJECT)).resolves.toEqual({
      kind: "unreadable",
    });
    expect(caseFigureFrom).not.toHaveBeenCalled();
  });

  it("refuses when the proposals could not be read", async () => {
    // A figure computed with no proposals omits every bank-derived expense,
    // which RAISES taxable profit and LOWERS the refund, invisibly.
    state.proposals = { kind: "unavailable" };

    await expect(loadCaseFigure(TOKEN_SUBJECT)).resolves.toEqual({
      kind: "unreadable",
    });
    expect(caseFigureFrom).not.toHaveBeenCalled();
  });

  it("reports a still-processing case as ITS OWN state, not as an outage", async () => {
    // The two need different sentences on screen: this one clears on its own
    // once the categorise pass runs, and telling the subbie something went
    // wrong would be false about their case.
    state.proposals = { kind: "awaiting_processing" };

    await expect(loadCaseFigure(TOKEN_SUBJECT)).resolves.toEqual({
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

    const loaded = await loadCaseFigure(TOKEN_SUBJECT);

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

    await loadCaseFigure(TOKEN_SUBJECT);

    expect(caseFigureFrom).toHaveBeenCalledWith(
      expect.objectContaining({ taxYear: "2025/26", region: null }),
    );
  });

  it("reads the per-person artefacts as the LEAD's on the token subject, never a profile's", async () => {
    // ⛔ A token proves the CASE, never the PERSON. Resolving a profile from the
    // lead's never-verified email would put one subbie's permanent method lock
    // on a stranger's profile whenever an address was mistyped at capture.
    await loadCaseFigure(TOKEN_SUBJECT);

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
                description: "SCREWFIX",
                date: "2025-06-01",
                moneyOutPence: 1000,
              },
            ],
          },
          outcome: {
            kind: "proposed",
            category: "materials",
            confidence: "high",
            reason: "Builders' merchant.",
          },
        },
      ],
    };

    await loadCaseFigure(TOKEN_SUBJECT);

    const [input] = caseFigureFrom.mock.calls[0] as unknown as [
      { scopedAnswers: readonly Answer[] },
    ];
    expect(input.scopedAnswers).toEqual([]);
  });
});

/**
 * THE SESSION SUBJECT, which this module used to refuse to serve in its doc
 * while `POST /api/billing/setup-intent` called it on both branches anyway.
 *
 * Both halves matter, and both are money. A signed-in customer's method locks
 * and vehicles are PROFILE-scoped once `promoteLeadArtefacts` has run, so a
 * lead-scoped read returns an empty roster; and their tax year and region come
 * off the adoptable case their authorisation is derived from, so re-reading the
 * lead row is a second source free to disagree with it. The fee band chosen
 * here is snapshotted into `payments.amount_pence` and billed without being
 * re-derived.
 */
describe("loadCaseFigure — the session subject", () => {
  it("reads the per-person artefacts as the PROFILE's", async () => {
    await loadCaseFigure(SESSION_SUBJECT);

    expect(listMethodLocks).toHaveBeenCalledWith({
      kind: "profile",
      profileId: "profile-9",
    });
    expect(listVehicles).toHaveBeenCalledWith({
      kind: "profile",
      profileId: "profile-9",
    });
  });

  it("recomputes against the CASE's own tax context and never re-reads the lead row", async () => {
    // `state.context` still holds 2025/26 + rest_of_uk, deliberately different
    // from the subject, so a fall-through to the lead row is visible rather
    // than indistinguishable.
    await loadCaseFigure(SESSION_SUBJECT);

    expect(taxContextFor).not.toHaveBeenCalled();
    expect(caseFigureFrom).toHaveBeenCalledWith(
      expect.objectContaining({ taxYear: "2024/25", region: "scotland" }),
    );
  });

  it("still reads the answers, proposals and scopes as the LEAD's", async () => {
    // Only the two per-person artefacts follow the subject. Answers, proposals
    // and scopes are facts about the CASE, so scoping them to a profile would
    // read a different case's claims for a customer with more than one.
    const loaded = await loadCaseFigure(SESSION_SUBJECT);

    expect(loaded.kind).toBe("figure");
    expect(caseFigureFrom).toHaveBeenCalledWith(
      expect.objectContaining({ proposals: [] }),
    );
  });

  it("refuses a case whose resolved year is missing, rather than reading one off the lead", async () => {
    // The caller may not have refused a lead with no tax year yet. Falling back
    // to `taxContextFor` here would silently price a mandate against a year the
    // authorise route would refuse.
    await expect(
      loadCaseFigure({ ...SESSION_SUBJECT, taxYear: null }),
    ).resolves.toEqual({ kind: "unreadable" });
    expect(taxContextFor).not.toHaveBeenCalled();
    expect(caseFigureFrom).not.toHaveBeenCalled();
  });
});
