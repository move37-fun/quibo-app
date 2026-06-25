import { describe, expect, it } from "vitest";
import {
  applyBands,
  calculateRefund,
  class4NicOn,
  expenseRateForTrade,
  incomeTaxOn,
} from "./calculator";
import { INCOME_TAX_BANDS } from "@/config/tax-rates";

describe("applyBands", () => {
  it("returns 0 for zero or negative amounts", () => {
    expect(applyBands(0, INCOME_TAX_BANDS)).toBe(0);
    expect(applyBands(-500, INCOME_TAX_BANDS)).toBe(0);
  });

  it("charges a single band when the amount stays inside it", () => {
    expect(applyBands(10_000, INCOME_TAX_BANDS)).toBeCloseTo(2_000); // 10k @ 20%
  });

  it("charges exactly to a band boundary", () => {
    expect(applyBands(37_700, INCOME_TAX_BANDS)).toBeCloseTo(7_540); // 37.7k @ 20%
  });

  it("spans multiple bands marginally", () => {
    // 37,700 @ 20% + 12,300 @ 40%
    expect(applyBands(50_000, INCOME_TAX_BANDS)).toBeCloseTo(7_540 + 4_920);
  });
});

describe("incomeTaxOn", () => {
  it("is zero at or below zero taxable income", () => {
    expect(incomeTaxOn(0)).toBe(0);
    expect(incomeTaxOn(-1_000)).toBe(0);
  });
});

describe("class4NicOn", () => {
  it("is zero below the lower profits limit", () => {
    expect(class4NicOn(12_570)).toBe(0);
    expect(class4NicOn(5_000)).toBe(0);
  });

  it("charges the main rate between the limits", () => {
    // (20,000 − 12,570) @ 6%
    expect(class4NicOn(20_000)).toBeCloseTo(7_430 * 0.06);
  });

  it("charges the reduced rate above the upper limit", () => {
    // 37,700 @ 6% + 9,730 @ 2%
    expect(class4NicOn(60_000)).toBeCloseTo(37_700 * 0.06 + 9_730 * 0.02);
  });
});

describe("expenseRateForTrade", () => {
  it("returns the configured per-trade rate", () => {
    expect(expenseRateForTrade("roofer")).toBe(0.3);
  });
  it("falls back to the default for unknown trades", () => {
    expect(expenseRateForTrade("astronaut")).toBe(0.25);
  });
});

describe("calculateRefund", () => {
  it("computes a typical plumber refund with all defaults", () => {
    const r = calculateRefund({ totalPaidBeforeDeductions: 40_000, trade: "plumber" });
    // expenses 10,000 → profit 30,000
    // income tax (30,000 − 12,570) @ 20% = 3,486
    // class4 (30,000 − 12,570) @ 6% = 1,045.8
    // taxDue = 4,531.8 ; cis = 8,000 ; refund = 3,468.2
    expect(r.breakdown.expenses).toBe(10_000);
    expect(r.breakdown.profit).toBe(30_000);
    expect(r.breakdown.incomeTax).toBe(3_486);
    expect(r.breakdown.class4Nic).toBe(1_046);
    expect(r.breakdown.taxDue).toBe(4_532);
    expect(r.breakdown.cisDeducted).toBe(8_000);
    expect(r.breakdown.refund).toBe(3_468);
    expect(r.central).toBe(3_468);
    expect(r.noRefundDue).toBe(false);
    expect(r.cisWasDefaulted).toBe(true);
    expect(r.expensesWereDefaulted).toBe(true);
    expect(r.disclaimer).toBe("Estimate — confirm before you file.");
  });

  it("returns low ≤ central ≤ high spanning the configured spread", () => {
    const r = calculateRefund({ totalPaidBeforeDeductions: 40_000, trade: "plumber" });
    expect(r.low).toBeLessThanOrEqual(r.central);
    expect(r.high).toBeGreaterThanOrEqual(r.central);
    expect(r.low).toBe(Math.round(3_468.2 * 0.9)); // 3,121
    expect(r.high).toBe(Math.round(3_468.2 * 1.1)); // 3,815
  });

  it("respects explicit CIS and expense overrides", () => {
    const r = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      cisDeducted: 9_000,
      annualExpenses: 5_000,
      trade: "plumber",
    });
    expect(r.cisWasDefaulted).toBe(false);
    expect(r.expensesWereDefaulted).toBe(false);
    expect(r.breakdown.expenses).toBe(5_000);
    expect(r.breakdown.cisDeducted).toBe(9_000);
    // profit 35,000 → tax (35,000−12,570)@20% = 4,486 ; nic 22,430@6% = 1,345.8
    expect(r.breakdown.taxDue).toBe(Math.round(4_486 + 1_345.8)); // 5,832
    expect(r.breakdown.refund).toBe(Math.round(9_000 - (4_486 + 1_345.8))); // 3,168
  });

  it("flags no refund when tax due exceeds CIS withheld", () => {
    const r = calculateRefund({ totalPaidBeforeDeductions: 100_000, trade: "plumber" });
    expect(r.noRefundDue).toBe(true);
    expect(r.central).toBe(0);
    expect(r.low).toBe(0);
    expect(r.high).toBe(0);
    expect(r.breakdown.refund).toBeLessThan(0); // underlying maths preserved
  });

  it("returns the full CIS amount when profit is below the personal allowance", () => {
    const r = calculateRefund({ totalPaidBeforeDeductions: 15_000, trade: "plumber" });
    // expenses 3,750 → profit 11,250 (< £12,570) → no income tax, no NIC
    expect(r.breakdown.incomeTax).toBe(0);
    expect(r.breakdown.class4Nic).toBe(0);
    expect(r.breakdown.taxDue).toBe(0);
    expect(r.central).toBe(3_000); // full 20% CIS back
  });

  it("clamps expenses to total and negative CIS to zero", () => {
    const r = calculateRefund({
      totalPaidBeforeDeductions: 20_000,
      annualExpenses: 50_000, // absurd — clamped to 20,000
      cisDeducted: -100, // clamped to 0
      trade: "electrician",
    });
    expect(r.breakdown.expenses).toBe(20_000);
    expect(r.breakdown.profit).toBe(0);
    expect(r.breakdown.cisDeducted).toBe(0);
    expect(r.central).toBe(0);
  });

  it("handles a zero-income edge case", () => {
    const r = calculateRefund({ totalPaidBeforeDeductions: 0, trade: "plumber" });
    expect(r.central).toBe(0);
    expect(r.noRefundDue).toBe(true);
    expect(r.breakdown.profit).toBe(0);
  });

  it("throws on invalid total", () => {
    expect(() => calculateRefund({ totalPaidBeforeDeductions: -1, trade: "plumber" })).toThrow();
    expect(() =>
      calculateRefund({ totalPaidBeforeDeductions: Number.NaN, trade: "plumber" }),
    ).toThrow();
  });

  it("defaults materials to zero when not supplied", () => {
    const r = calculateRefund({ totalPaidBeforeDeductions: 40_000, trade: "plumber" });
    expect(r.breakdown.materials).toBe(0);
    expect(r.breakdown.cisDeducted).toBe(8_000); // full 20% × total
  });

  it("takes the defaulted CIS off the labour element only (total − materials)", () => {
    const r = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      materials: 10_000,
      trade: "plumber",
    });
    // CIS base is 30,000 → 20% = 6,000 (vs 8,000 on the full total)
    expect(r.breakdown.materials).toBe(10_000);
    expect(r.breakdown.cisDeducted).toBe(6_000);
    expect(r.cisWasDefaulted).toBe(true);
    // Profit side is unchanged: materials are NOT yet deducted from profit, so
    // expenses (40,000 × 25% = 10,000) and taxDue match the all-defaults case.
    expect(r.breakdown.expenses).toBe(10_000);
    expect(r.breakdown.profit).toBe(30_000);
    expect(r.breakdown.taxDue).toBe(4_532);
    // refund = 6,000 − 4,531.8 = 1,468.2
    expect(r.breakdown.refund).toBe(1_468);
    expect(r.central).toBe(1_468);
  });

  it("ignores materials when CIS is entered explicitly (statement already excludes them)", () => {
    const r = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      materials: 10_000,
      cisDeducted: 8_000,
      trade: "plumber",
    });
    expect(r.cisWasDefaulted).toBe(false);
    expect(r.breakdown.cisDeducted).toBe(8_000); // not re-reduced by materials
    expect(r.breakdown.materials).toBe(10_000); // still recorded for transparency
  });

  it("clamps materials to the total so the labour base never goes negative", () => {
    const r = calculateRefund({
      totalPaidBeforeDeductions: 20_000,
      materials: 50_000, // absurd — clamped to 20,000
      trade: "electrician",
    });
    expect(r.breakdown.materials).toBe(20_000);
    expect(r.breakdown.cisDeducted).toBe(0); // (20,000 − 20,000) × 20%
  });

  it("caps an over-stated user CIS figure at 30% of the labour base", () => {
    const r = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      cisDeducted: 20_000, // implausible — capped to 30% × 40,000 = 12,000
      trade: "plumber",
    });
    expect(r.cisWasDefaulted).toBe(false);
    expect(r.breakdown.cisDeducted).toBe(12_000);
  });

  it("applies the 30% CIS cap against the labour base (total − materials)", () => {
    const r = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      materials: 10_000, // labour base 30,000 → cap = 9,000
      cisDeducted: 15_000, // capped to 9,000
      trade: "plumber",
    });
    expect(r.breakdown.cisDeducted).toBe(9_000);
  });

  it("leaves a plausible user CIS figure (≤30% of labour base) untouched", () => {
    const r = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      cisDeducted: 9_000, // 22.5% — under the 30% cap, unchanged
      trade: "plumber",
    });
    expect(r.breakdown.cisDeducted).toBe(9_000);
  });

  it("treats materialsAlreadyClaimed as a no-op on the result (forward-looking guard)", () => {
    const base = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      materials: 10_000,
      trade: "plumber",
    });
    const claimed = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      materials: 10_000,
      materialsAlreadyClaimed: true,
      trade: "plumber",
    });
    // Materials don't feed the profit side today, so the flag changes nothing.
    expect(claimed).toEqual(base);
  });
});
