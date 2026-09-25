import { describe, expect, it } from "vitest";

import {
  DEFAULT_EXPENSE_RATE,
  TRADE_EXPENSE_RATES,
  VAT_REGISTRATION_THRESHOLD,
} from "@/config/tax-rates";
import { expenseRateForTrade } from "@/lib/engine/calculator";
import {
  declaredEstimateFrom,
  NO_TRADE_DECLARED,
} from "@/lib/estimate/declared-estimate";

/**
 * What is under test is the TWO THINGS this wrapper adds — the gross-up reaching the
 * engine and the no-trade expense rate — plus the outcomes the estimate page has to
 * render. The engine's own arithmetic (bands, NIC, the range width) is hand-computed in
 * lib/engine/calculator.test.ts and deliberately not re-asserted here.
 */
describe("declaredEstimateFrom", () => {
  it("replays saved waitlist refinements instead of a default expense guess", () => {
    const outcome = declaredEstimateFrom("3000", {
      expenses: 8_000,
      materials: 2_000,
    });
    expect(outcome.kind).toBe("estimate");
    if (outcome.kind !== "estimate") return;
    expect(outcome.estimate.breakdown.expenses).toBe(8_000);
    expect(outcome.estimate.breakdown.materials).toBe(2_000);
    expect(outcome.estimate.expensesWereDefaulted).toBe(false);
  });
  it("grosses the declared monthly pay up to the year the engine works on", () => {
    const outcome = declaredEstimateFrom("3000");

    expect(outcome.kind).toBe("estimate");
    if (outcome.kind !== "estimate") return;
    // 3,000 x 12 / 0.8 (one month, as received, to a year before CIS came off).
    expect(outcome.estimate.breakdown.totalPaidBeforeDeductions).toBe(45_000);
  });

  it("prices a lead who never chose a trade at the default expense rate", () => {
    const outcome = declaredEstimateFrom("3000");

    expect(outcome.kind).toBe("estimate");
    if (outcome.kind !== "estimate") return;
    // 25% of the year's pay, materials being nil — never a real trade's average.
    expect(outcome.estimate.breakdown.expenses).toBe(
      45_000 * DEFAULT_EXPENSE_RATE,
    );
    expect(outcome.estimate.expensesWereDefaulted).toBe(true);
  });

  it("keeps NO_TRADE_DECLARED absent from the per-trade rate table", () => {
    // The guard behind the test above. If someone ever adds an "unknown" key to
    // TRADE_EXPENSE_RATES, an implicit lookup would start pricing these leads on a
    // real trade's average — this is what makes that a failing test rather than a
    // silent change to an advertised figure.
    expect(TRADE_EXPENSE_RATES[NO_TRADE_DECLARED]).toBeUndefined();
    expect(expenseRateForTrade(NO_TRADE_DECLARED)).toBe(DEFAULT_EXPENSE_RATE);
  });

  it("returns the VAT gate from the monthly pay that crosses the threshold", () => {
    // 6,000 x 12 / 0.8 = exactly the £90,000 registration threshold, so this is the
    // boundary and it is REACHABLE — a subbie can declare it. That subbie needs
    // SA103F and a human, not a self-serve range.
    //
    // The boundary was £6,250 until Aaron's 4 Sep 2026 ruling moved the gross-up to
    // ÷ 0.8; £6,000 is the same £90,000 threshold read through the new factor.
    expect((6000 * 12) / 0.8).toBe(VAT_REGISTRATION_THRESHOLD);
    expect(declaredEstimateFrom("6000").kind).toBe("vat");
    // One pound under still estimates: the gate is at or above, not near.
    expect(declaredEstimateFrom("5999").kind).toBe("estimate");
  });

  it("reads a blank, junk or non-positive figure as nothing to estimate on", () => {
    // Each of these reaches the page as "ask them the question", never as a £0 refund.
    for (const raw of ["", "   ", "not a number", "0", "-500"]) {
      expect(declaredEstimateFrom(raw).kind).toBe("none");
    }
  });

  it("accepts the money formats people actually type", () => {
    // parseMoney is the single source of truth, and the field is editable, so a typed
    // "£3,000" must land on the same estimate as a stored "3000".
    for (const raw of ["£3,000", "3,000", " 3000 "]) {
      const outcome = declaredEstimateFrom(raw);
      expect(outcome.kind).toBe("estimate");
      if (outcome.kind !== "estimate") continue;
      expect(outcome.estimate.breakdown.totalPaidBeforeDeductions).toBe(45_000);
    }
  });
});
