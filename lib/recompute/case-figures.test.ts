import { describe, expect, it } from "vitest";
import { DEFAULT_TAX_REGION, TAX_YEAR } from "@/config/tax-rates";
import { asProposal, type Proposal } from "@/lib/expense-categorize/types";
import { splitByScope } from "@/lib/expense-form/answer-scope";
import { lineKeys, scopeDigest } from "@/lib/expense-form/scope";
import { type Answer, questionId } from "@/lib/live-questions/types";
import { caseFigureFrom } from "./case-figures";

/**
 * The two lines the subbie actually saw when they said "all for work", plus
 * the third one a LATER statement upload added to the same merchant group.
 * Splitting them out is what lets the stale-scope fixture below be built from
 * the real digest rather than a hand-written hash.
 */
const ORIGINAL_LINES = [
  { date: "2025-05-02", description: "TRAVIS PERKINS 118", moneyOutPence: 1 },
  { date: "2025-06-11", description: "TRAVIS PERKINS 118", moneyOutPence: 1 },
];
const ADDED_LINE = {
  date: "2025-09-30",
  description: "TRAVIS PERKINS 118",
  moneyOutPence: 1_019_998,
};

const MERCHANT = "travis perkins";

/**
 * One LOW-confidence materials group. Low confidence is deliberate: it is
 * asked under `confirm_group:<key>` rather than `confirm_batch:<key>`, which
 * is the id the scope fixture below has to stamp.
 */
const materials: Proposal = asProposal({
  group: {
    merchantKey: MERCHANT,
    exampleDescription: "TRAVIS PERKINS 118",
    lines: [...ORIGINAL_LINES, ADDED_LINE],
    totalPence: 1_020_000,
  },
  outcome: {
    kind: "proposed",
    category: "materials",
    confidence: "low",
    reason: "Builders' merchant.",
  },
});

const CONFIRM_ID = questionId("confirm_group", MERCHANT);

const confirmAnswer: Answer = {
  questionId: CONFIRM_ID,
  kind: "confirm_group",
  accepted: true,
  category: "materials",
};

/** £30,000 turnover, £6,000 of CIS stopped at source. */
const turnoverAnswer: Answer = {
  questionId: questionId("turnover_declared"),
  kind: "turnover_declared",
  turnoverPence: 3_000_000,
  cisDeductedPence: 600_000,
};

const rosterAnswer: Answer = {
  questionId: questionId("vehicle_roster"),
  kind: "vehicle_roster",
  vehicles: [],
};

const materialsDeclaredAnswer: Answer = {
  questionId: questionId("cis_materials_declared"),
  kind: "cis_materials_declared",
  materialsPence: 0,
};

const disposalAnswer: Answer = {
  questionId: questionId("disposal_proceeds"),
  kind: "disposal_proceeds",
  proceedsPence: 0,
};

/** Everything `buildQuestions` asks unconditionally, all answered. */
const CASE_ANSWERS: readonly Answer[] = [
  rosterAnswer,
  turnoverAnswer,
  materialsDeclaredAnswer,
  disposalAnswer,
];

function figureFrom(
  scopedAnswers: readonly Answer[],
  overrides: {
    taxYear?: string;
    region?: "rest_of_uk" | "scotland" | null;
  } = {},
) {
  return caseFigureFrom({
    proposals: [materials],
    // These fixtures are hand-built raw lists, and `scopedAnswers` now demands
    // the `ScopedAnswerList` brand. Mint it the way production does — through
    // the real `splitByScope`, with no scopes to read, which is its documented
    // "nothing to filter" path and returns the list untouched — rather than
    // casting. A cast here would defeat the brand in the one file that asserts
    // it, and would also silently mask a fixture that stopped being filtered.
    scopedAnswers: splitByScope(scopedAnswers, [materials], undefined).inScope,
    locks: [],
    knownVehicles: [],
    // No per-line decisions in these fixtures: an empty map is "this lead has
    // never been through the ledger", which computes exactly the group-level
    // figure every assertion below was written against.
    dispositions: new Map(),
    taxYear: overrides.taxYear ?? TAX_YEAR,
    region: overrides.region === undefined ? "rest_of_uk" : overrides.region,
  });
}

describe("caseFigureFrom", () => {
  it("refuses a saved manual van item if the known vehicle roster changed", () => {
    const manual: Answer = {
      questionId: "additional_expenses",
      kind: "additional_expenses",
      items: [
        {
          id: "8144c76d-b41b-4494-8142-61891d95ef3f",
          label: "Fuel",
          group: "van",
          category: "motor_and_fuel",
          month: "2025-09",
          workPence: 12_000,
        },
      ],
    };
    const out = figureFrom([
      ...CASE_ANSWERS,
      {
        questionId: "motor_method:v1",
        kind: "motor_method",
        vehicleId: "v1",
        method: "actuals",
        businessMiles: null,
      },
      manual,
    ]);
    expect(out).toEqual({
      kind: "refused",
      refusal: "manual_van_cost_needs_correction",
    });
  });
  it("produces NO figure at all while a question is still outstanding", () => {
    // Turnover IS answered here, so a figure could have been computed — which
    // is the point. The outstanding question is the disposal one, and a
    // provisional total that silently omits whatever it was about is the exact
    // failure this branch exists to prevent: it reconciles against every other
    // number on the screen, and the customer cannot see anything is missing.
    const out = figureFrom([
      rosterAnswer,
      turnoverAnswer,
      materialsDeclaredAnswer,
      confirmAnswer,
    ]);

    expect(out.kind).toBe("outstanding");
    // The shape carries no result key AT ALL, not a null one: a caller cannot
    // accidentally read a figure out of this outcome.
    expect("result" in out).toBe(false);
    expect("flags" in out).toBe(false);
    if (out.kind !== "outstanding") throw new Error("expected outstanding");
    expect(out.applied.outstanding.map((q) => q.kind)).toContain(
      "disposal_proceeds",
    );
  });

  it("reports missing_input when the turnover answer is not a turnover answer", () => {
    // THE ONE STATE where the two derivations disagree, and the reason this
    // outcome is not dead code. `buildQuestions` decides "already asked?" on
    // the QUESTION ID, while `recomputeInputFromAnswers` reads the answer by
    // KIND — so a row carrying the turnover question id with some other kind
    // closes the question without supplying the figure. Fail-closed: no
    // figure, and the reason says which answer is missing.
    const out = figureFrom([
      rosterAnswer,
      materialsDeclaredAnswer,
      disposalAnswer,
      confirmAnswer,
      {
        questionId: questionId("turnover_declared"),
        kind: "cis_materials_declared",
        materialsPence: 0,
      },
    ]);

    expect(out).toEqual({
      kind: "missing_input",
      missing: "turnover_declared",
    });
  });

  it("passes a recompute refusal through for a tax year we hold no figures for", () => {
    const out = figureFrom([...CASE_ANSWERS, confirmAnswer], {
      taxYear: "2019/20",
    });

    expect(out).toEqual({ kind: "refused", refusal: "unsupported_tax_year" });
  });

  it("passes a recompute refusal through for a region we hold no signed-off bands for", () => {
    // Scotland, asked for EXPLICITLY. This is also what stops the null-region
    // fallback below from being written as an unconditional
    // `region = DEFAULT_TAX_REGION`: that would compute rest-of-UK bands for a
    // Scottish subbie and hand back a figure that reconciles against every
    // other box on the form.
    const out = figureFrom([...CASE_ANSWERS, confirmAnswer], {
      region: "scotland",
    });

    expect(out).toEqual({ kind: "refused", refusal: "unsupported_tax_region" });
  });

  it("produces the figure AND the second-check flags once everything is answered", () => {
    const out = figureFrom([...CASE_ANSWERS, confirmAnswer]);

    if (out.kind !== "ready")
      throw new Error(`expected ready, got ${out.kind}`);
    expect(out.result.boxes.box9).toBe(30_000);
    // The confirmed group, in full: no work-amount answer means no reduction.
    expect(out.result.expenses.confirmedClaimsPence).toBe(1_020_000);
    expect(out.result.boxes.box20).toBe(10_200);
    expect(out.applied.confirmed).toHaveLength(1);
    // £10,200 of expenses on £30,000 of turnover is 0.34, over Aaron's 0.3
    // ceiling. Asserted rather than merely `toHaveLength(0)` because an empty
    // array is what a hardcoded `flags: []` would also produce.
    expect(out.flags.map((f) => f.code)).toContain("expense_ratio_high");
    expect(out.region).toBe("rest_of_uk");
  });

  it("passes added costs into the same second-check flags used at authorisation", () => {
    const out = figureFrom([
      ...CASE_ANSWERS,
      confirmAnswer,
      {
        questionId: "additional_expenses",
        kind: "additional_expenses",
        items: [
          {
            id: "6c251a38-5ac3-42a6-8ecd-ce29604c9a3f",
            label: "Cash-paid insurance",
            group: "professional_fees",
            category: "professional_fees",
            month: "2025-09",
            workPence: 600_000,
          },
        ],
      },
    ]);
    if (out.kind !== "ready")
      throw new Error(`expected ready, got ${out.kind}`);
    expect(out.result.expenses.manualCostsPence).toBe(600_000);
    expect(out.flags).toContainEqual(
      expect.objectContaining({
        code: "single_claim_large",
        message: expect.stringContaining("Cash-paid insurance"),
        merchantKey: null,
      }),
    );
  });

  // ⚠️ RENAMED, body untouched. It used to be titled "uses the SCOPED answers,
  // never the raw list", which overstated what it can prove: `caseFigureFrom`
  // receives ONE list and structurally cannot tell which one it was given. That
  // guarantee is now the `ScopedAnswerList` brand (lib/expense-form/answer-scope.ts),
  // asserted at compile time in that module's own test. What the body below
  // really pins is the outstanding guard, against a genuinely widened group
  // built through the real `splitByScope`.
  it("refuses to produce a figure for a group a later upload widened", () => {
    // The defect, end to end. The subbie said "all for work" about a group of
    // TWO lines; a later statement upload added a third worth £10,199.98 to the
    // same merchant group. Over the RAW list that stale confirmation still
    // reads as an answer, so nothing is outstanding and the whole widened group
    // is claimed — every figure real, reconciling perfectly, and £10,199.98 of
    // it never seen by the person authorising it.
    const rawAnswers: readonly Answer[] = [...CASE_ANSWERS, confirmAnswer];
    const answerScopes = new Map<string, string | null>([
      [CONFIRM_ID, scopeDigest(lineKeys(ORIGINAL_LINES))],
    ]);
    const { inScope: scopedAnswers } = splitByScope(
      rawAnswers,
      [materials],
      answerScopes,
    );

    // Built through the real `splitByScope`, so this fixture is a genuine
    // stale answer rather than a hand-cut list.
    expect(scopedAnswers).not.toContainEqual(confirmAnswer);

    const scoped = figureFrom(scopedAnswers);
    const raw = figureFrom(rawAnswers);

    // THE TWO READINGS GIVE DIFFERENT ANSWERS, which is what makes this test
    // worth having: the scoped reading re-asks the group and therefore refuses
    // to produce a figure, while the raw one produces one that is £10,200 too
    // generous.
    expect(scoped.kind).toBe("outstanding");
    if (scoped.kind !== "outstanding") throw new Error("expected outstanding");
    expect(scoped.applied.outstanding.map((q) => q.id)).toContain(CONFIRM_ID);
    expect(scoped.applied.confirmed).toHaveLength(0);

    if (raw.kind !== "ready") throw new Error("expected ready");
    expect(raw.result.expenses.confirmedClaimsPence).toBe(1_020_000);
  });

  it("falls back to the default region when the lead never gave one", () => {
    // A lead captured before the region question existed. The fallback lives
    // inside this function rather than at each call site, so the screen and
    // the route that commits the figure cannot resolve an absent region
    // differently and compute two different returns for one case.
    const out = figureFrom([...CASE_ANSWERS, confirmAnswer], { region: null });

    if (out.kind !== "ready")
      throw new Error(`expected ready, got ${out.kind}`);
    expect(out.region).toBe(DEFAULT_TAX_REGION);
    // Identical to the figure an explicit rest-of-UK region produces — the
    // fallback resolves the region, it does not take a different route.
    const explicit = figureFrom([...CASE_ANSWERS, confirmAnswer], {
      region: DEFAULT_TAX_REGION,
    });
    if (explicit.kind !== "ready") throw new Error("expected ready");
    expect(out.result).toEqual(explicit.result);
  });
});
