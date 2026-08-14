import { describe, expect, it } from "vitest";
import type { ExpenseCategoryId } from "@/config/expense-categories";
import {
  SECOND_CHECK_SIGNED_OFF,
  type SecondCheckThresholds,
} from "@/config/second-check";
import type { ConfirmedClaim } from "@/lib/live-questions/types";
import { evaluateSecondCheck, runSecondCheck } from "./second-check";
import type { RecomputeResult } from "./types";

const THRESHOLDS: SecondCheckThresholds = {
  maxExpenseRatio: 0.6,
  maxSingleCategoryRatio: 0.4,
  maxSingleClaimPence: 500_000,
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
  };
}

/** A result shaped only as far as `evaluateSecondCheck` reads it. */
function result(box9: number, box20: number): RecomputeResult {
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
      box28: box9 - box20,
      box31: box9 - box20,
      box38: 0,
    },
    taxDuePence: 0,
    overpaidPence: 0,
    withheldDisposalPence: null,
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

  it("flags one category taking an implausible share of turnover", () => {
    // £15,000 of motor on £30,000 turnover = 0.5 > 0.4
    const flags = evaluateSecondCheck(
      result(30_000, 15_000),
      [claim("motor_and_fuel", 1_500_000, "bp")],
      THRESHOLDS,
    );
    const flag = flags.find((f) => f.code === "category_share_high");
    expect(flag).toBeDefined();
    // The message names the customer-facing label, never the raw id.
    expect(flag?.message).toContain("Motor & fuel");
  });

  it("sums a category across merchants rather than judging each alone", () => {
    // Three £6,000 motor claims are the same risk as one £18,000 claim, and only
    // the total reveals it — each alone is 0.15 of turnover, well under the 0.4
    // per-category ratio, while together they are 0.45 and breach it.
    const flags = evaluateSecondCheck(
      result(40_000, 18_000),
      [
        claim("motor_and_fuel", 600_000, "bp"),
        claim("motor_and_fuel", 600_000, "shell"),
        claim("motor_and_fuel", 600_000, "esso"),
      ],
      { ...THRESHOLDS, maxSingleClaimPence: 10_000_000 },
    );
    expect(flags.map((f) => f.code)).toContain("category_share_high");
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

  it("does not divide by zero on a nil turnover", () => {
    expect(() =>
      evaluateSecondCheck(result(0, 0), [], THRESHOLDS),
    ).not.toThrow();
  });
});

describe("runSecondCheck", () => {
  it("returns NOTHING while the gate is closed", () => {
    // Guards the LIVE behaviour: whatever the rules would say, a closed gate
    // means no flag reaches a customer.
    const flags = runSecondCheck(result(30_000, 20_000), [
      claim("materials", 2_000_000, "screwfix"),
    ]);
    expect(SECOND_CHECK_SIGNED_OFF).toBe(false);
    expect(flags).toEqual([]);
  });
});
