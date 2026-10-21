import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  computeSa103sBoxes,
  deriveSa103sValues,
  HMRC_BOXES_SIGNED_OFF,
  SA_ONLINE_FILING_DEADLINE,
  SA_PAPER_FILING_DEADLINE,
  SA103S_BOX_MAP,
  SA103S_CASH_BASIS_EMPTY_BOXES,
  SA103S_DETAIL_BOX_MAP,
  SA103S_FORM_VERSION,
  SA103S_SHORT_FORM_TURNOVER_LIMIT,
  SA103S_TAX_YEAR_END,
  SA103S_TAX_YEAR_START,
  type Sa103sBoxKey,
} from "@/config/hmrc-boxes";
import type { RefundBreakdown, RefundEstimate } from "@/lib/engine/types";

/**
 * Build a RefundEstimate around a specific breakdown. deriveSa103sValues only reads
 * `totalPaidBeforeDeductions`, `profit`, `cisDeducted` and `expensesWereDefaulted`; the
 * remaining fields are filled consistently so the fixture is a valid RefundEstimate.
 */
function estimateWith(
  breakdown: Partial<RefundBreakdown>,
  opts: { expensesWereDefaulted?: boolean } = {},
): RefundEstimate {
  const full: RefundBreakdown = {
    totalPaidBeforeDeductions: 30_000,
    materials: 0,
    expenses: 6_600,
    profit: 23_400,
    region: "rest_of_uk",
    personalAllowance: 12570,
    taxableIncome: 10830,
    incomeTax: 0,
    class4Nic: 0,
    taxDue: 0,
    cisDeducted: 6_000,
    refund: 6_000,
    ...breakdown,
  };
  return {
    low: 0,
    central: full.refund,
    high: full.refund,
    breakdown: full,
    noRefundDue: full.refund <= 0,
    expensesWereDefaulted: opts.expensesWereDefaulted ?? false,
    cisWasDefaulted: false,
    disclaimer: "Estimate: confirm before you file.",
  };
}

describe("SA103S_BOX_MAP", () => {
  it("maps profit and loss boxes in the form's reading order", () => {
    // Boxes 24.1 and 25 sit between 21 and 28 because that is where the form prints
    // them — the capital-allowances block comes after the net profit and before the
    // taxable-profit calculation that subtracts it.
    //
    // 24.1 BEFORE 25, matching the template: SES 2's left column prints 23, 24, 24.1
    // then 25 downward. Aaron added 24.1 on 2026-08-18 ("box 24.1 for the 100%
    // zero-emission car allowance; box 25 for the normal writing-down allowances").
    expect(SA103S_BOX_MAP.map((b) => b.box)).toEqual([
      "9",
      "10",
      "20",
      "21",
      "22",
      "24.1",
      "25",
      "28",
      "31",
      "32",
      "38",
    ]);
    expect(SA103S_BOX_MAP.map((b) => b.key)).toEqual([
      "turnover",
      "otherBusinessIncome",
      "totalAllowableExpenses",
      "netProfit",
      "netLoss",
      "zeroEmissionCarAllowance",
      "capitalAllowances",
      "netBusinessProfit",
      "totalTaxableProfits",
      "netBusinessLoss",
      "cisDeducted",
    ] satisfies Sa103sBoxKey[]);
  });

  it("does NOT populate boxes 11 (materials) or 19 (other expenses) as filing rows", () => {
    const boxes = SA103S_BOX_MAP.map((b) => b.box);
    expect(boxes).not.toContain("11");
    expect(boxes).not.toContain("19");
  });

  it("frames box 20 as the subbie's own real expenses, never a trade average", () => {
    const box20 = SA103S_BOX_MAP.find((b) => b.box === "20");
    // The old hint said "estimated from a trade average" — that framing must be gone.
    expect(box20?.hint.toLowerCase()).not.toContain("average");
    expect(box20?.hint.toLowerCase()).toContain("real");
  });

  it("pins the confirmed form version", () => {
    expect(SA103S_FORM_VERSION).toBe("2025-26");
  });

  it("pins the tax-year bounds and turnover ceiling to that form year", () => {
    // Both taken from the form's own printed wording; the route validates against them.
    expect(SA103S_TAX_YEAR_START).toBe("2025-04-06");
    expect(SA103S_TAX_YEAR_END).toBe("2026-04-05");
    expect(SA103S_SHORT_FORM_TURNOVER_LIMIT).toBe(90_000);
  });

  it("keeps both filing deadlines on the year the form covers", () => {
    // HMRC's rule: paper by 31 October FOLLOWING the end of the tax year, online by the
    // following 31 January. Derived from SA103S_TAX_YEAR_END here rather than retyped, so
    // bumping the form year without bumping the deadlines fails instead of printing a stale
    // year on a customer's screen — where a passed deadline next to a live Download button
    // costs them a £100 late-filing penalty.
    const endYear = Number(SA103S_TAX_YEAR_END.slice(0, 4));
    expect(SA_PAPER_FILING_DEADLINE).toBe(`31 October ${endYear}`);
    expect(SA_ONLINE_FILING_DEADLINE).toBe(`31 January ${endYear + 1}`);
  });
});

describe("computeSa103sBoxes — boxes 28 and 31 (Aaron, 3 Aug 2026)", () => {
  const figures = {
    turnover: 42_000,
    totalAllowableExpenses: 9_000,
    cisDeducted: 8_400,
    // No car on actuals in this fixture set — the pre-box-25 behaviour this
    // describe block still pins.
    capitalAllowances: 0,
    zeroEmissionCarAllowance: 0,
    otherBusinessIncome: 0,
  };

  it("sets box 28 = box 21 and box 31 = box 28", () => {
    // On this profitable example box 22 is empty, as are 23–27 and 29/30, so the form's own sums
    // collapse to box 21. Asserted as a relationship, not a literal, so the identity is what
    // is being tested.
    const b = computeSa103sBoxes(figures);
    expect(b.box21).toBe(33_000);
    expect(b.box28).toBe(b.box21);
    expect(b.box31).toBe(b.box28);
  });

  it("leaves both blank when the net profit is nil — the form says 'if positive'", () => {
    // Expenses exactly equal to turnover is allowed (it is not a loss), but zero is not
    // POSITIVE, so 28/31 must be null rather than a printed 0.
    const b = computeSa103sBoxes({
      ...figures,
      totalAllowableExpenses: 42_000,
    });
    expect(b.box21).toBe(0);
    expect(b.box22).toBeNull();
    expect(b.box28).toBeNull();
    expect(b.box31).toBeNull();
    expect(b.box32).toBeNull();
  });

  it("leaves both blank on a negative net profit too", () => {
    const b = computeSa103sBoxes({
      ...figures,
      totalAllowableExpenses: 50_000,
    });
    expect(b.box21).toBeLessThan(0);
    expect(b.box22).toBe(8_000);
    expect(b.box28).toBeNull();
    expect(b.box31).toBeNull();
    expect(b.box32).toBe(8_000);
  });
});

describe("computeSa103sBoxes — HMRC's rounding rule (Aaron, 2026-08-10)", () => {
  // The form instructs: round in the taxpayer's favour. Income DOWN, expenses
  // and tax paid UP. One test per direction, as the sign-off asked, so a later
  // refactor cannot quietly restore symmetric Math.round — which was wrong in
  // both directions roughly half the time and reconciles perfectly either way,
  // so nothing downstream would catch it.
  //
  // .5 values are used deliberately: they are exactly where Math.round and the
  // correct rule disagree, so each assertion below FAILS under the old code.
  const pence = {
    turnover: 42_000.5,
    totalAllowableExpenses: 9_000.5,
    cisDeducted: 8_400.5,
    capitalAllowances: 0,
    zeroEmissionCarAllowance: 0,
    otherBusinessIncome: 0,
  };

  it("rounds turnover DOWN — income never inflated", () => {
    expect(computeSa103sBoxes(pence).box9).toBe(42_000); // not 42,001
  });

  it("rounds allowable expenses UP — costs never understated", () => {
    expect(computeSa103sBoxes(pence).box20).toBe(9_001); // not 9,000
  });

  it("rounds CIS deducted UP — tax already paid never understated", () => {
    expect(computeSa103sBoxes(pence).box38).toBe(8_401); // not 8,400
  });

  it("compounds into the SMALLEST net profit, which is the whole point", () => {
    const b = computeSa103sBoxes(pence);
    // 42,000 − 9,001 = 32,999. Symmetric rounding would give 42,001 − 9,000 =
    // 33,001, i.e. £2 more profit to be taxed on.
    expect(b.box21).toBe(32_999);
    // box21 must NOT be rounded a second time — it is already the difference of
    // two integers, and re-rounding could only push it back the other way.
    expect(Number.isInteger(b.box21)).toBe(true);
  });

  it("leaves whole-pound figures untouched, so ordinary returns are unchanged", () => {
    const b = computeSa103sBoxes({
      turnover: 42_000,
      totalAllowableExpenses: 9_000,
      cisDeducted: 8_400,
      capitalAllowances: 0,
      zeroEmissionCarAllowance: 0,
      otherBusinessIncome: 0,
    });
    expect(b.box9).toBe(42_000);
    expect(b.box20).toBe(9_000);
    expect(b.box38).toBe(8_400);
  });

  it("rounds a sub-half fraction the favourable way too, not to nearest", () => {
    // .9 income floors to .0 and .1 costs ceil upward — the cases where
    // "favourable" and "nearest" diverge most visibly.
    const b = computeSa103sBoxes({
      turnover: 42_000.9,
      totalAllowableExpenses: 9_000.1,
      cisDeducted: 8_400.1,
      capitalAllowances: 0,
      zeroEmissionCarAllowance: 0,
      otherBusinessIncome: 0,
    });
    expect(b.box9).toBe(42_000);
    expect(b.box20).toBe(9_001);
    expect(b.box38).toBe(8_401);
  });
});

describe("deriveSa103sValues", () => {
  it("reads turnover (box 9) and CIS (box 38) straight from the breakdown", () => {
    const v = deriveSa103sValues(
      estimateWith({ totalPaidBeforeDeductions: 30_000, cisDeducted: 6_000 }),
    );
    expect(v.turnover.value).toBe(30_000);
    expect(v.cisDeducted.value).toBe(6_000);
  });

  it("box 20 = turnover − net profit (folds materials + expenses into one figure)", () => {
    // total 30,000; materials 2,000; labour-side expenses 6,600 → profit 21,400.
    // box 20 must be 30,000 − 21,400 = 8,600 = 6,600 + 2,000 (expenses + materials).
    const v = deriveSa103sValues(
      estimateWith({
        totalPaidBeforeDeductions: 30_000,
        materials: 2_000,
        expenses: 6_600,
        profit: 21_400,
      }),
    );
    expect(v.totalAllowableExpenses.value).toBe(8_600);
  });

  it("box 21 (net profit) is computed as box 9 − box 20 exactly", () => {
    const v = deriveSa103sValues(
      estimateWith({
        totalPaidBeforeDeductions: 30_000,
        materials: 2_000,
        expenses: 6_600,
        profit: 21_400,
      }),
    );
    expect(v.netProfit.value).toBe(
      (v.turnover.value as number) - (v.totalAllowableExpenses.value as number),
    );
    expect(v.netProfit.value).toBe(21_400);
  });

  it("rounds each figure to whole pounds", () => {
    const v = deriveSa103sValues(
      estimateWith({
        totalPaidBeforeDeductions: 30_000.4,
        profit: 21_400.6,
        cisDeducted: 5_999.5,
      }),
    );
    expect(v.turnover.value).toBe(30_000);
    // box 20 = round(30000.4) is not how it's built; box20 = round(total − profit) = round(8599.8) = 8600
    expect(v.totalAllowableExpenses.value).toBe(8_600);
    expect(v.cisDeducted.value).toBe(6_000);
    // identity still holds against the rounded turnover
    expect(v.netProfit.value).toBe(
      (v.turnover.value as number) - (v.totalAllowableExpenses.value as number),
    );
  });

  it("marks box 25 NOT APPLICABLE — the estimate never asks about a vehicle", () => {
    // A DISTINCT reason from the other two, deliberately. "onlyIfPositive" states the
    // form's complete-if-positive instruction (boxes 28/31) and "needsRealExpenses"
    // says we hold an estimate where a real figure is required. Neither is true here:
    // the calculator has no vehicle, method or acquisition question at all, so this
    // box is not merely nil for this subbie — it is outside what the estimate covers.
    const v = deriveSa103sValues(
      estimateWith({ totalPaidBeforeDeductions: 30_000, cisDeducted: 6_000 }),
    );
    expect(v.capitalAllowances.value).toBeNull();
    expect(v.capitalAllowances.unavailableReason).toBe("notApplicable");
  });

  it("keeps box 25 not-applicable even when expenses were defaulted", () => {
    // The withheld branch must not sweep box 25 into "needsRealExpenses": supplying a
    // real expenses figure would not produce a capital allowance either, so telling
    // the subbie to enter one from their own records would be an instruction they
    // cannot act on.
    const v = deriveSa103sValues(
      estimateWith(
        { totalPaidBeforeDeductions: 30_000, cisDeducted: 6_000 },
        { expensesWereDefaulted: true },
      ),
    );
    expect(v.capitalAllowances.unavailableReason).toBe("notApplicable");
  });

  describe("when the estimate used a trade-average default (Aaron: never feed the filing return)", () => {
    const v = deriveSa103sValues(
      estimateWith(
        {
          totalPaidBeforeDeductions: 30_000,
          profit: 23_400,
          cisDeducted: 6_000,
        },
        { expensesWereDefaulted: true },
      ),
    );

    it("withholds box 20 and box 21 (subbie enters their own real figure)", () => {
      expect(v.totalAllowableExpenses.value).toBeNull();
      expect(v.totalAllowableExpenses.unavailableReason).toBe(
        "needsRealExpenses",
      );
      expect(v.netProfit.value).toBeNull();
      expect(v.netProfit.unavailableReason).toBe("needsRealExpenses");
    });

    it("withholds boxes 28 and 31 too — they are box 21, so they inherit its fate", () => {
      // Showing a figure here while box 21 is withheld would put the trade average back into
      // a filing figure by the back door.
      for (const box of [v.netBusinessProfit, v.totalTaxableProfits]) {
        expect(box.value).toBeNull();
        expect(box.unavailableReason).toBe("needsRealExpenses");
      }
    });

    it("still supplies the always-real boxes 9 and 38", () => {
      expect(v.turnover.value).toBe(30_000);
      expect(v.cisDeducted.value).toBe(6_000);
    });
  });
});

describe("sign-off gate", () => {
  it("is live once the box mapping is signed off", () => {
    expect(HMRC_BOXES_SIGNED_OFF).toBe(true);
  });
});

describe("SA103S_DETAIL_BOX_MAP", () => {
  it("lists the six non-figure boxes in the form's reading order", () => {
    expect(SA103S_DETAIL_BOX_MAP.map((b) => b.box)).toEqual([
      "1",
      "2",
      "5Q",
      "6Q",
      "7",
      "8",
    ]);
  });

  it("keys each row to the prepared-return field it reads", () => {
    expect(SA103S_DETAIL_BOX_MAP.map((b) => b.key)).toEqual([
      "businessDescription",
      "businessPostcode",
      "startedInYear",
      "ceasedInYear",
      "accountingDate",
      "accountingBasis",
    ]);
  });

  it("never collides with a figure box", () => {
    const figures = new Set(SA103S_BOX_MAP.map((b) => b.box));
    for (const detail of SA103S_DETAIL_BOX_MAP) {
      expect(figures.has(detail.box)).toBe(false);
    }
  });

  it("keeps box 8 as the cash-basis box the form says must stay empty", () => {
    const box8 = SA103S_DETAIL_BOX_MAP.find((b) => b.box === "8");
    expect(box8?.key).toBe("accountingBasis");
    // The polarity trap: a TICK declares traditional accounting, blank declares cash.
    expect(SA103S_CASH_BASIS_EMPTY_BOXES).toContain("8");
  });

  it("uses the full verbatim label for box 8, including the income/expenses clause", () => {
    const box8 = SA103S_DETAIL_BOX_MAP.find((b) => b.box === "8");
    // The form prints this exact wording; see SA103S_CASH_BASIS_EMPTY_BOXES doc block.
    expect(box8?.label).toContain("to calculate your income and expenses");
  });

  it("uses the full verbatim labels for 5Q and 6Q, including the X-marking instruction", () => {
    const box5q = SA103S_DETAIL_BOX_MAP.find((b) => b.box === "5Q");
    const box6q = SA103S_DETAIL_BOX_MAP.find((b) => b.box === "6Q");
    // The form prints these exact wordings; see config/hmrc-pdf-layout.ts lines 526 and 538.
    expect(box5q?.label).toMatch(/you must put 'X' in one box$/);
    expect(box6q?.label).toMatch(/you must put 'X' in one box$/);
  });
});

describe("computeSa103sBoxes — box 25 breaks the box-28 shortcut", () => {
  const base = {
    turnover: 40_000,
    totalAllowableExpenses: 10_000,
    cisDeducted: 8_000,
    zeroEmissionCarAllowance: 0,
    otherBusinessIncome: 0,
  };

  it("leaves box 25 EMPTY when there is no capital allowance", () => {
    const b = computeSa103sBoxes({ ...base, capitalAllowances: 0 });
    expect(b.box25).toBeNull();
    expect(b.box28).toBe(30_000); // unchanged: box 21 with nothing to subtract
  });

  // THE REGRESSION. Against the old `box28 = box21` this returns 30,000 and
  // over-states profit by the whole allowance, while reconciling against box 21.
  it("subtracts box 25 from box 28, per the form's printed sum", () => {
    const b = computeSa103sBoxes({ ...base, capitalAllowances: 1_200 });
    expect(b.box21).toBe(30_000);
    expect(b.box25).toBe(1_200);
    expect(b.box28).toBe(28_800);
    expect(b.box31).toBe(28_800);
  });

  it("moves a profit erased by capital allowances into box 32", () => {
    const b = computeSa103sBoxes({
      ...base,
      totalAllowableExpenses: 39_000,
      capitalAllowances: 1_200,
    });
    expect(b.box21).toBe(1_000);
    expect(b.box22).toBeNull();
    expect(b.box28).toBeNull();
    expect(b.box31).toBeNull();
    expect(b.box32).toBe(200);
  });

  it("rounds a capital allowance UP, in the taxpayer's favour", () => {
    const b = computeSa103sBoxes({ ...base, capitalAllowances: 1_200.01 });
    expect(b.box25).toBe(1_201);
  });

  // THE REGRESSION FOR BOX 10, and it is the same shape as the box-24.1 one below:
  // the form states the sum, and omitting a term produces a figure that agrees with
  // everything computed FROM it. SES 1 prints "21 Net profit … (if box 9 + box 10
  // minus box 20 is positive)".
  it("includes box 10 in net profit, as the form's own formula does", () => {
    const b = computeSa103sBoxes({
      ...base,
      capitalAllowances: 0,
      zeroEmissionCarAllowance: 0,
      otherBusinessIncome: 2_000,
    });
    expect(b.box10).toBe(2_000);
    // 40,000 + 2,000 − 10,000. Without box 10 as a term this is 30,000, and boxes
    // 28 and 31 would follow it down consistently.
    expect(b.box21).toBe(32_000);
    expect(b.box28).toBe(32_000);
    expect(b.box31).toBe(32_000);
  });

  it("leaves box 10 EMPTY rather than printing a 0", () => {
    const b = computeSa103sBoxes({
      ...base,
      capitalAllowances: 0,
      zeroEmissionCarAllowance: 0,
      otherBusinessIncome: 0,
    });
    expect(b.box10).toBeNull();
    expect(b.box21).toBe(30_000);
  });

  it("rounds box 10 DOWN, because it is INCOME", () => {
    // The opposite direction from every allowance box. Income down, costs up — the
    // taxpayer's favour, and the rule printed on the form. Rounding this one up
    // would tax £1 of income that was never received.
    const b = computeSa103sBoxes({
      ...base,
      capitalAllowances: 0,
      zeroEmissionCarAllowance: 0,
      otherBusinessIncome: 2_000.9,
    });
    expect(b.box10).toBe(2_000);
  });

  it("carries box 10 THROUGH the allowance subtraction, not around it", () => {
    // Both ends of the form's arithmetic at once: box 10 adds at box 21, the two
    // allowance boxes subtract at box 28. 40,000 + 2,000 − 10,000 = 32,000, less
    // 1,200 and 8,000 = 22,800.
    const b = computeSa103sBoxes({
      ...base,
      otherBusinessIncome: 2_000,
      capitalAllowances: 1_200,
      zeroEmissionCarAllowance: 8_000,
    });
    expect(b.box21).toBe(32_000);
    expect(b.box28).toBe(22_800);
  });

  // THE REGRESSION FOR BOX 24.1. The form's printed term is "(boxes 22 to 25.2)",
  // which INCLUDES 24.1 — so subtracting only box 25 over-states profit by the whole
  // zero-emission allowance while still reconciling against box 21. Nothing on the
  // page would reveal it, which is the same trap box 25 was added under.
  it("subtracts box 24.1 from box 28 as well as box 25", () => {
    const b = computeSa103sBoxes({
      ...base,
      capitalAllowances: 0,
      zeroEmissionCarAllowance: 30_000,
      otherBusinessIncome: 0,
    });
    expect(b.box21).toBe(30_000);
    expect(b.box24_1).toBe(30_000);
    expect(b.box25).toBeNull();
    expect(b.box28).toBeNull(); // the allowance exactly wipes the profit out
  });

  it("subtracts BOTH allowance boxes when a subbie has one of each", () => {
    // Two cars: one new EV on the 100%, one 120 g/km car on the special rate.
    const b = computeSa103sBoxes({
      ...base,
      capitalAllowances: 1_200,
      zeroEmissionCarAllowance: 8_000,
      otherBusinessIncome: 0,
    });
    expect(b.box21).toBe(30_000);
    expect(b.box24_1).toBe(8_000);
    expect(b.box25).toBe(1_200);
    expect(b.box28).toBe(20_800);
    expect(b.box31).toBe(20_800);
  });

  it("leaves box 24.1 EMPTY rather than printing a 0", () => {
    // A printed 0 asserts a nil allowance nobody made; the filler's "absent => skip"
    // branch needs null to leave the comb alone.
    const b = computeSa103sBoxes({
      ...base,
      capitalAllowances: 0,
      zeroEmissionCarAllowance: 0,
      otherBusinessIncome: 0,
    });
    expect(b.box24_1).toBeNull();
  });

  it("rounds box 24.1 UP, in the taxpayer's favour, like every other cost", () => {
    const b = computeSa103sBoxes({
      ...base,
      capitalAllowances: 0,
      zeroEmissionCarAllowance: 8_000.01,
    });
    expect(b.box24_1).toBe(8_001);
  });

  it("keeps Aaron's signed-off box 25 example untouched by box 24.1's arrival", () => {
    // £20,000 car at 120 g/km -> £1,200 in box 25, and he confirmed box 28 at
    // £34,800 on 2026-08-18. Adding a second allowance box must not move it.
    const b = computeSa103sBoxes({
      turnover: 48_000,
      totalAllowableExpenses: 12_000,
      cisDeducted: 9_600,
      capitalAllowances: 1_200,
      zeroEmissionCarAllowance: 0,
      otherBusinessIncome: 0,
    });
    expect(b.box21).toBe(36_000);
    expect(b.box25).toBe(1_200);
    expect(b.box24_1).toBeNull();
    expect(b.box28).toBe(34_800);
  });

  it("keeps boxes 28 and 31 blank when the allowance wipes out the profit", () => {
    const b = computeSa103sBoxes({ ...base, capitalAllowances: 30_000 });
    expect(b.box28).toBeNull();
    expect(b.box31).toBeNull();
  });
});

describe("box 25 and box 28 hints stay true whether or not a capital allowance exists", () => {
  // Box 28's hint used to be shown on BOTH the estimate-based guide (box 25 always
  // notApplicable) and the online handover (a real box 25 can be present) — see
  // OnlineHandover.tsx's "row.hint" and the box map's own "entry.hint" — before
  // HmrcBoxGuide was deleted. The online handover is now the ONLY surface that renders it,
  // so the invariant is single-surface today; it still has to hold for the notApplicable
  // shape too, because `deriveSa103sValues` — which used to feed the deleted guide — is
  // orphaned rather than removed (see the note by its declaration in config/hmrc-boxes.ts),
  // so that shape returns the moment it is revived.
  it("box 28's hint does not assert there are no capital allowances to apply", () => {
    const box28 = SA103S_BOX_MAP.find((b) => b.box === "28");
    // The old wording ("you have no adjustments or capital allowances to
    // apply") is FALSE for anyone with a car on actual costs, sitting right
    // beneath the box 25 row that just printed one.
    expect(box28?.hint.toLowerCase()).not.toContain("no adjustments");
    expect(box28?.hint.toLowerCase()).not.toContain("no capital allowances");
    // The form's own "complete if positive" rule is still true and must survive.
    expect(box28?.hint.toLowerCase()).toContain("blank");
  });

  it("box 25's hint does not claim we asked the customer, on the surface that never does", () => {
    const box25 = SA103S_BOX_MAP.find((b) => b.box === "25");
    // The deleted HmrcBoxGuide asked nothing about a vehicle at all, and
    // `deriveSa103sValues` — orphaned now, not removed (see NOT_APPLICABLE_ON_THE_ESTIMATE
    // and the note by its declaration) — still encodes that: "we work this out from what
    // you told us" is imprecise there, since nothing was ever asked.
    expect(box25?.hint.toLowerCase()).not.toContain("what you told us");
    // Must still tell the subbie the figure is OURS, and instruct only in the
    // safe direction (no amount shown ⇒ empty) — see the hint's own doc block
    // on why that safe-direction wording is load-bearing.
    expect(box25?.hint.toLowerCase()).toContain("empty");
  });
});

describe("the cash-basis empty-box list after box 25 leaves it", () => {
  it("no longer forbids box 25", () => {
    expect(SA103S_CASH_BASIS_EMPTY_BOXES).not.toContain("25");
  });

  it("still forbids box 8 and the rest of the capital-allowance block", () => {
    for (const box of ["8", "23", "24", "25.1", "25.2", "26"]) {
      expect(SA103S_CASH_BASIS_EMPTY_BOXES).toContain(box);
    }
  });
});

/**
 * The boxes the `computeSa103sBoxes` docblock DEFINES a formula for, read out of the
 * source file itself. That docblock calls itself the place the sums "live in ONE place
 * and can never drift" — this is what makes that claim testable rather than aspirational.
 *
 * Left-hand sides ONLY (`box N = ...`). A box merely mentioned on a right-hand side or
 * in the surrounding prose must not count: box 28's own formula names boxes 24.1 and 25,
 * so counting mentions would let the list pass while never defining them — exactly the
 * drift this pins. Boxes we deliberately do NOT write (22, 26, 27, 29, 30, 10.1 …) are
 * discussed in that docblock too, and they correctly do not appear as definitions.
 */
function boxesDefinedInComputeDocblock(): string[] {
  const source = readFileSync(
    new URL("./hmrc-boxes.ts", import.meta.url),
    "utf8",
  );
  const at = source.indexOf("export function computeSa103sBoxes(");
  expect(at).toBeGreaterThan(-1);
  // The docblock is the comment block immediately preceding the function.
  const before = source.slice(0, at);
  const docblock = before.slice(before.lastIndexOf("/**"));
  return [...docblock.matchAll(/^\s*\*\s+box (\d+(?:\.\d+)?)\s*=/gm)].map(
    (m) => m[1],
  );
}

describe("the computeSa103sBoxes docblock is pinned to SA103S_BOX_MAP", () => {
  /**
   * THE DRIFT THIS EXISTS TO CATCH, which has already happened twice. Box 10 (18 Aug
   * 2026) and box 24.1 (18 Aug 2026) were added to `SA103S_BOX_MAP` and written by
   * `computeSa103sBoxes`, while the docblock above it kept saying `box 21 = box 9 −
   * box 20` and `box 28 = box 21 − box 25`. Nothing failed: a comment cannot be wrong
   * at runtime, so the only thing standing between that prose and a reader was someone
   * re-deriving the formula by hand. The stale copy then propagated — into the reviewer
   * subagent's blocking rules, where it instructed a 🔴 flag on the correct code.
   *
   * Both directions matter. A box entering the map without entering the docblock is the
   * drift we had; a box leaving the map while the docblock still defines it would leave
   * a formula documented for a box nothing writes.
   */
  it("defines a formula for exactly the boxes the map carries", () => {
    expect([...boxesDefinedInComputeDocblock()].sort()).toEqual(
      [...SA103S_BOX_MAP.map((b) => b.box)].sort(),
    );
  });

  it("defines each box exactly once", () => {
    const defined = boxesDefinedInComputeDocblock();
    expect(defined.length).toBe(new Set(defined).size);
  });

  // Guards the guard: a regex that silently stopped matching would make the assertion
  // above trivially true (two empty arrays), and the drift would be unpinned again.
  it("actually finds the formula list", () => {
    expect(boxesDefinedInComputeDocblock().length).toBeGreaterThan(5);
  });
});

describe("a written box is never also forced empty", () => {
  /**
   * The structural half of the same drift. `SA103S_BOX_MAP` says "write this box";
   * `SA103S_CASH_BASIS_EMPTY_BOXES` says "force this box empty". A box on both lists is
   * a contradiction the filler resolves silently, and getting it wrong is invisible on
   * the page. This is the invariant box 25 satisfied by LEAVING the empty list when a car
   * on actual costs started writing it (7 Aug 2026) — and that box 24.1 satisfies only
   * because it happened never to be on that list, which nothing asserted until now.
   */
  it("SA103S_BOX_MAP and SA103S_CASH_BASIS_EMPTY_BOXES are disjoint", () => {
    const written = new Set(SA103S_BOX_MAP.map((b) => b.box));
    expect(SA103S_CASH_BASIS_EMPTY_BOXES.filter((b) => written.has(b))).toEqual(
      [],
    );
  });
});
