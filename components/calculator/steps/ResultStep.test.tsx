// @vitest-environment jsdom

/**
 * The result screen is mostly caveats, and a caveat silently dropped during a file move
 * looks like nothing at all — the figure still renders, the container's tests still
 * pass, and the estimate quietly stops saying what it does not account for. These pin
 * the CONDITIONAL ones, because an unconditional paragraph is at least visible on every
 * render; a conditional one only appears for the subset of users it applies to.
 *
 * The fixture is fully typed against RefundEstimate rather than cast, so adding a field
 * to the engine's output is a compile error here instead of an untested branch.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "../../../test/dom-stubs";
import { ResultStep } from "@/components/calculator/steps/ResultStep";
import { TAX_YEAR } from "@/config/tax-rates";
import { getTradeById, type Trade } from "@/config/trades";
import type { RefundEstimate } from "@/lib/engine/types";

const found = getTradeById("plumber");
if (!found)
  throw new Error("the plumber trade is missing from config/trades.ts");
// Re-bound after the guard: TypeScript does not carry a module-scope narrowing into
// the nested function bodies below, so `found` alone would still be `Trade | undefined`
// at the JSX call site.
const trade: Trade = found;

function estimateWith(over: Partial<RefundEstimate> = {}): RefundEstimate {
  return {
    low: 1800,
    central: 2100,
    high: 2400,
    noRefundDue: false,
    disclaimer: "Estimate — confirm before you file.",
    expensesWereDefaulted: false,
    cisWasDefaulted: false,
    breakdown: {
      totalPaidBeforeDeductions: 42000,
      materials: 0,
      expenses: 9000,
      profit: 33000,
      region: "rest_of_uk",
      personalAllowance: 12570,
      taxableIncome: 20430,
      incomeTax: 4100,
      class4Nic: 2200,
      taxDue: 6300,
      cisDeducted: 8400,
      refund: 2100,
    },
    ...over,
  };
}

function renderResult(
  over: Partial<RefundEstimate> = {},
  props: { taxYear?: string; assetsEntered?: boolean } = {},
) {
  return render(
    <ResultStep
      estimate={estimateWith(over)}
      trade={trade}
      taxYear={TAX_YEAR}
      monthlyPay="3,000"
      assetsEntered={false}
      onEdit={() => {}}
      onWantExact={() => {}}
      {...props}
    />,
  );
}

afterEach(cleanup);

describe("ResultStep", () => {
  it("shows the range and its disclaimer, never a single figure", () => {
    renderResult();
    expect(
      screen.getByText(/Estimate — confirm before you file\./),
    ).toBeTruthy();
    // Both ends must be on screen: a lone central figure would read as a promise.
    expect(screen.getByText(/£1,800/)).toBeTruthy();
    expect(screen.getByText(/£2,400/)).toBeTruthy();
  });

  it("says so when the expenses or CIS figures were defaulted", () => {
    renderResult({ expensesWereDefaulted: true, cisWasDefaulted: true });
    expect(screen.getByText(/average/i)).toBeTruthy();
    expect(screen.getByText(/standard 20%/i)).toBeTruthy();
  });

  it("caveats a claim year the engine does not hold rates for", () => {
    // The engine only carries signed-off current-year rates; an earlier claim year is
    // estimated on those as a guide and the screen has to say so.
    renderResult({}, { taxYear: "2022/23" });
    expect(screen.getByText(/current-year/i)).toBeTruthy();
  });

  it("adds no year caveat when the claim year IS the current year", () => {
    // Anchors the branch: an unconditional caveat would satisfy the test above while
    // telling every current-year user their figure is on the wrong rates.
    renderResult();
    expect(screen.queryByText(/current-year/i)).toBe(null);
  });

  it("says assets are recorded but not counted", () => {
    renderResult({}, { assetsEntered: true });
    expect(screen.getByText(/not reflected in this estimate/i)).toBeTruthy();
  });

  it("states the no-refund case without hiding the breakdown", () => {
    renderResult({ noRefundDue: true });
    expect(
      screen.getByText(/No refund showing on these figures/i),
    ).toBeTruthy();
    expect(screen.getByText("Profit")).toBeTruthy();
  });

  // Pins the fix for the misreading in James's 8 Sep 2026 report: the allowance
  // must be VISIBLE, not merely applied inside `incomeTax`. Asserts the figures
  // too, not just the labels — a row showing the wrong number would still pass a
  // label-only check, and this is the panel a subbie decides to trust.
  it("shows the personal allowance and the income actually taxed", () => {
    renderResult();
    expect(screen.getByText("Tax-free allowance")).toBeTruthy();
    expect(screen.getByText("−£12,570")).toBeTruthy();
    expect(screen.getByText("Taxable income")).toBeTruthy();
    // The fixture's profit is £33,000, so £33,000 − £12,570.
    expect(screen.getByText("£20,430")).toBeTruthy();
  });

  // The typed monthly figure is pay AS RECEIVED, so the caption must not claim it
  // is pre-CIS. It said "before" until James spotted it.
  it("describes the monthly figure as after CIS", () => {
    renderResult();
    expect(screen.getByText(/a month, after CIS came off/i)).toBeTruthy();
  });
});
