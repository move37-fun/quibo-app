import { describe, expect, it } from "vitest";
import type { ExpenseCategoryId } from "@/config/expense-categories";
import {
  SECOND_CHECK_SIGNED_OFF,
  SECOND_CHECK_THRESHOLDS,
  type SecondCheckThresholds,
} from "@/config/second-check";
import type { ManualCostItem } from "@/lib/expense-form/manual-costs";
import type { ConfirmedClaim } from "@/lib/live-questions/types";
import { evaluateSecondCheck, runSecondCheck } from "./second-check";
import type { RecomputeResult } from "./types";

// Deliberately NOT the live figures: `evaluateSecondCheck` takes its thresholds as
// an argument precisely so the arithmetic is asserted independently of whatever is
// signed off. The live values are pinned in config/second-check.test.ts.
//
// The materials tolerance here is 0.5 and the LIVE one is 1.0, which is not drift:
// a mid-range tolerance is the only way to assert that the comparison respects the
// number at all. At 1.0 the "inside the tolerance" case does not exist, so a suite
// written only against the live figure could not tell a working comparison from one
// that always fires. The live boundary is asserted separately, at the bottom.
const THRESHOLDS: SecondCheckThresholds = {
  maxExpenseRatio: 0.6,
  maxSingleClaimPence: 500_000,
  minMaterialsClaimedRatio: 0.5,
};

function claim(
  category: ExpenseCategoryId,
  claimablePence: number,
  merchantKey: string,
): ConfirmedClaim {
  return {
    proposal: {
      group: { merchantKey },
    } as unknown as ConfirmedClaim["proposal"],
    category,
    claimablePence,
    evidence: "document",
    // The second check tests the claimed figure against thresholds; how the
    // figure was reduced is the authorisation screen's concern, not its own.
    basis: null,
  };
}

/**
 * A result shaped only as far as `evaluateSecondCheck` reads it.
 *
 * `declaredCisMaterialsPence` defaults to null — the state of every case where
 * the customer has not been asked yet — so the existing rules keep being
 * asserted against a result that carries no materials declaration at all.
 */
function result(
  box9: number,
  box20: number,
  declaredCisMaterialsPence: number | null = null,
): RecomputeResult {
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
      box9,
      box20,
      box21: box9 - box20,
      box22: box20 > box9 ? box20 - box9 : null,
      box25: null,
      box24_1: null,
      box10: null,
      box28: box9 - box20,
      box31: box9 - box20,
      box32: box20 > box9 ? box20 - box9 : null,
      box38: 0,
    },
    taxDuePence: 0,
    overpaidPence: 0,
    declaredCisMaterialsPence,
    capitalAllowancePence: 0,
    capitalAllowances: [],
  };
}

// The ARITHMETIC is asserted unconditionally, with thresholds passed in. This is
// the tieredMileagePence / mileageClaimPence split: a test wrapped in
// `if (SECOND_CHECK_SIGNED_OFF)` would assert nothing for the entire life of a
// closed flag, which is most of the time that matters.
describe("evaluateSecondCheck", () => {
  it("counts an added materials cost in the CIS comparison and checks its individual size", () => {
    const added: ManualCostItem = {
      id: "ee37854f-7e5a-44f7-8bc9-ef0b9bdd9714",
      label: "Timber paid in cash",
      group: "materials",
      category: "materials",
      month: "2025-09",
      workPence: 600_000,
    };
    const base = result(30_000, 6_000, 600_000);
    const withAdded: RecomputeResult = {
      ...base,
      expenses: {
        ...base.expenses,
        confirmedClaimsPence: 0,
        manualCostsPence: added.workPence,
        manualCosts: [added],
      },
    };
    const flags = evaluateSecondCheck(withAdded, [], THRESHOLDS);
    expect(flags.map((flag) => flag.code)).toEqual(["single_claim_large"]);
    expect(flags[0].message).toContain("Timber paid in cash");
    expect(flags[0].merchantKey).toBeNull();
  });

  it("passes a modest claim", () => {
    // £2,000 on £30,000 turnover — under every threshold. Deliberately NOT
    // £5,000: the single-claim ceiling is inclusive ("at or above"), so a
    // £5,000 fixture would sit exactly on it and fire.
    const flags = evaluateSecondCheck(
      result(30_000, 2_000),
      [claim("materials", 200_000, "screwfix")],
      THRESHOLDS,
    );
    expect(flags).toEqual([]);
  });

  it("flags an expense ratio above the threshold", () => {
    // £20,000 expenses on £30,000 turnover = 0.67 > 0.6
    const flags = evaluateSecondCheck(
      result(30_000, 20_000),
      [claim("materials", 2_000_000, "screwfix")],
      THRESHOLDS,
    );
    expect(flags.map((f) => f.code)).toContain("expense_ratio_high");
  });

  it("does NOT flag one category dominating the total — Aaron declined that rule", () => {
    // £15,000 of motor on £30,000 turnover is half the turnover in one category,
    // and used to raise `category_share_high`. Aaron, 2026-08-18: "Any single
    // expense category — Don't need this one." The rule and its code are gone, and
    // this test is what stops them being reinstated without asking him again.
    //
    // The expense RATIO rule still catches this case (£15,000/£30,000 = 0.5 > 0.3
    // live), which is part of why he judged the per-category one redundant.
    const flags = evaluateSecondCheck(
      result(30_000, 15_000),
      [claim("motor_and_fuel", 1_500_000, "bp")],
      { ...THRESHOLDS, maxExpenseRatio: 0.9, maxSingleClaimPence: 10_000_000 },
    );
    expect(flags).toEqual([]);
  });

  it("flags a single claim over the ceiling and names its merchant", () => {
    const flags = evaluateSecondCheck(
      result(30_000, 6_000),
      [claim("tools_and_equipment", 600_000, "toolstation")],
      THRESHOLDS,
    );
    const flag = flags.find((f) => f.code === "single_claim_large");
    expect(flag?.merchantKey).toBe("toolstation");
  });

  // Aaron, 2026-08-13, in the same answer that ruled the CIS materials figure
  // out as a cost: "we could have a warning as in part 1 if the materials cost
  // is less than what was stated in part 1?"
  it("flags materials claimed far below what the CIS statements were said to show", () => {
    // Declared £8,000 of materials on their statements; claimed £400 at
    // merchants. 0.05 of the declared figure, well under the 0.5 tolerance.
    const flags = evaluateSecondCheck(
      result(30_000, 2_000, 800_000),
      [claim("materials", 40_000, "screwfix")],
      THRESHOLDS,
    );
    const flag = flags.find((f) => f.code === "materials_claimed_low");
    expect(flag).toBeDefined();
    // Both sides are named, so the customer can see which figure to go and
    // check rather than being told only that something is off.
    expect(flag?.message).toContain("£8,000");
    expect(flag?.message).toContain("£400");
  });

  it("does NOT flag a shortfall inside the tolerance", () => {
    // Declared £8,000, claimed £5,000 — 0.625, above this fixture's 0.5 tolerance.
    // Asserts that the comparison HONOURS the number it is given; it is not a claim
    // about what the number should be. Aaron set the live tolerance to zero on
    // 2026-08-21, so in production this shortfall DOES ask — see the live-boundary
    // test at the bottom of this file.
    const flags = evaluateSecondCheck(
      result(30_000, 2_000, 800_000),
      [claim("materials", 500_000, "screwfix")],
      THRESHOLDS,
    );
    expect(flags.map((f) => f.code)).not.toContain("materials_claimed_low");
  });

  it("sums materials across merchants before judging the shortfall", () => {
    // £3,000 at each of three merchants is £9,000 against £8,000 declared —
    // no shortfall at all. Judging any single merchant alone would flag it.
    const flags = evaluateSecondCheck(
      result(30_000, 2_000, 800_000),
      [
        claim("materials", 300_000, "screwfix"),
        claim("materials", 300_000, "jewson"),
        claim("materials", 300_000, "travis"),
      ],
      { ...THRESHOLDS, maxSingleClaimPence: 10_000_000 },
    );
    expect(flags.map((f) => f.code)).not.toContain("materials_claimed_low");
  });

  it("says NOTHING about materials when none were declared", () => {
    // The unasked case (null) and the honest "my statements show no materials"
    // case (zero) must BOTH stay silent. Zero is the one that would divide by
    // zero, and it is also the commonest real answer — Aaron's point that a
    // contractor may print a materials line purely to stop tax at source cuts
    // the other way too.
    for (const declared of [null, 0]) {
      const flags = evaluateSecondCheck(
        result(30_000, 2_000, declared),
        [claim("materials", 0, "screwfix")],
        THRESHOLDS,
      );
      expect(flags.map((f) => f.code)).not.toContain("materials_claimed_low");
    }
  });

  it("flags a customer who claimed NO materials at all against a declared figure", () => {
    // The case the rule exists for: a subbie who believes the materials on
    // their CIS statement already claimed itself, and so claims nothing. This
    // is the one flag that points at money they are OWED.
    const flags = evaluateSecondCheck(
      result(30_000, 2_000, 800_000),
      [claim("tools_and_equipment", 20_000, "toolstation")],
      THRESHOLDS,
    );
    expect(flags.map((f) => f.code)).toContain("materials_claimed_low");
  });

  it("does not divide by zero on a nil turnover", () => {
    expect(() =>
      evaluateSecondCheck(result(0, 0), [], THRESHOLDS),
    ).not.toThrow();
  });

  // AT THE LIVE TOLERANCE, not the fixture's. Aaron, 2026-08-21: "anything below
  // what's on the CIS statement is just a warning". Asserted here rather than only
  // as a number in config/second-check.test.ts because "any shortfall" is a claim
  // about BEHAVIOUR at the boundary, and the two ways to get it wrong are both
  // invisible in the constant: a `<=` would fire on an exact match and nag every
  // honest customer, and a tolerance a hair under 1 would forgive a real shortfall.
  describe("at the live materials tolerance", () => {
    it("asks on a shortfall of a single penny", () => {
      const flags = evaluateSecondCheck(
        result(30_000, 2_000, 800_000),
        [claim("materials", 799_999, "screwfix")],
        SECOND_CHECK_THRESHOLDS,
      );
      expect(flags.map((f) => f.code)).toContain("materials_claimed_low");
    });

    it("stays quiet when the claim matches the declaration exactly", () => {
      const flags = evaluateSecondCheck(
        result(30_000, 2_000, 800_000),
        [claim("materials", 800_000, "screwfix")],
        SECOND_CHECK_THRESHOLDS,
      );
      expect(flags.map((f) => f.code)).not.toContain("materials_claimed_low");
    });

    it("stays quiet when they claimed MORE than they declared", () => {
      // Common and innocent: materials bought outside CIS work, or a contractor
      // who printed no materials figure at all. Over-claiming against the
      // statement is not this rule's business.
      const flags = evaluateSecondCheck(
        result(30_000, 2_000, 800_000),
        [claim("materials", 900_000, "screwfix")],
        SECOND_CHECK_THRESHOLDS,
      );
      expect(flags.map((f) => f.code)).not.toContain("materials_claimed_low");
    });
  });
});

describe("runSecondCheck — the LIVE door", () => {
  it("now lets a flag through, on Aaron's thresholds", () => {
    // The gate opened on 2026-08-19. £20,000 of expenses on £30,000 turnover is
    // 0.67, well past his 30%.
    expect(SECOND_CHECK_SIGNED_OFF).toBe(true);
    const flags = runSecondCheck(result(30_000, 20_000), [
      claim("materials", 2_000_000, "screwfix"),
    ]);
    expect(flags.map((f) => f.code)).toContain("expense_ratio_high");
  });

  it("fires the expense-ratio rule at HIS 30%, not the old 60%", () => {
    // £12,000 on £30,000 is 0.4 — under the placeholder, over his figure. This is
    // the case that changed behaviour, and the reason flag volume needs checking
    // against real data before this is relied on.
    const flags = runSecondCheck(result(30_000, 12_000), [
      claim("materials", 1_200_000, "screwfix"),
    ]);
    expect(flags.map((f) => f.code)).toContain("expense_ratio_high");
  });

  it("NOW fires the materials flag, because he set that tolerance too", () => {
    // Declared £5,000 of materials on the statements, claimed nothing at all. This
    // test asserted the OPPOSITE until 2026-08-21, when Aaron supplied the last
    // threshold that was still ours: "anything below what's on the CIS statement is
    // just a warning". Inverted rather than deleted, because the thing worth pinning
    // is unchanged — that the LIVE door's behaviour is asserted through the live
    // door, so a rule exercised elsewhere with a tolerance passed in can never be
    // mistaken for the rule being active in production.
    //
    // This is also the shape the rule exists for: someone who thinks the materials
    // figure on their CIS statement claimed itself, and so claims nothing.
    const flags = runSecondCheck(
      { ...result(30_000, 3_000), declaredCisMaterialsPence: 500_000 },
      [],
    );
    expect(flags.map((f) => f.code)).toContain("materials_claimed_low");
  });
});
