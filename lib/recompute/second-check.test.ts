import { describe, expect, it } from "vitest";
import type { ExpenseCategoryId } from "@/config/expense-categories";
import {
  SECOND_CHECK_SIGNED_OFF,
  type SecondCheckThresholds,
} from "@/config/second-check";
import type { ConfirmedClaim } from "@/lib/live-questions/types";
import { evaluateSecondCheck, runSecondCheck } from "./second-check";
import type { RecomputeResult } from "./types";

// Deliberately NOT the live figures: `evaluateSecondCheck` takes its thresholds as
// an argument precisely so the arithmetic is asserted independently of whatever is
// signed off. The live values are pinned in config/second-check.test.ts, and the
// materials tolerance is set HERE so the rule stays tested while it is inert in
// production.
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
      missingVehiclePence: 0,
      mileagePence: null,
      useOfHomePence: null,
      totalPence: box20 * 100,
      withheld: [],
    },
    boxes: {
      box9,
      box20,
      box21: box9 - box20,
      box25: null,
      box24_1: null,
      box10: null,
      box28: box9 - box20,
      box31: box9 - box20,
      box38: 0,
    },
    taxDuePence: 0,
    overpaidPence: 0,
    withheldDisposalPence: null,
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
    // Declared £8,000, claimed £5,000 — 0.625, above the 0.5 tolerance. Some
    // gap is normal (VAT, cash, a different tax year), and a rule that fired
    // here would fire on almost every honest case.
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

  it("still fires NO materials flag, because that tolerance is not his", () => {
    // Declared £5,000 of materials on the statements, claimed nothing. Under a 0.5
    // tolerance this would flag — and it deliberately does not, because the live
    // tolerance is null. Asserted through the LIVE door on purpose: the rule being
    // tested elsewhere with a tolerance passed in must not be mistaken for the rule
    // being active in production.
    const flags = runSecondCheck(
      { ...result(30_000, 3_000), declaredCisMaterialsPence: 500_000 },
      [],
    );
    expect(flags.map((f) => f.code)).not.toContain("materials_claimed_low");
  });
});
