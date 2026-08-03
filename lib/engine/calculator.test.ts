import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_EXPENSE_RATE,
  INCOME_TAX_BANDS,
  MAX_DEFAULT_EXPENSE_RATE,
  TRADE_EXPENSE_RATES,
} from "@/config/tax-rates";
import {
  applyBands,
  calculateRefund,
  class4NicOn,
  expenseRateForTrade,
  incomeTaxOn,
  multiYearBandFor,
  shouldShowLowFigureNudge,
} from "./calculator";
import type { RefundInput } from "./types";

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
    expect(expenseRateForTrade("roofer")).toBe(0.25);
  });
  it("falls back to the default for unknown trades", () => {
    expect(expenseRateForTrade("astronaut")).toBe(0.25);
  });
});

describe("default expense rate ceiling", () => {
  // The clamp in calculateRefund would silently absorb an over-ceiling table
  // value, so the configured figures have to be checked directly — otherwise a
  // future edit to TRADE_EXPENSE_RATES looks fine and is quietly ignored.
  it("keeps every per-trade rate at or under the ceiling", () => {
    for (const [trade, rate] of Object.entries(TRADE_EXPENSE_RATES)) {
      expect(
        rate,
        `${trade} exceeds MAX_DEFAULT_EXPENSE_RATE`,
      ).toBeLessThanOrEqual(MAX_DEFAULT_EXPENSE_RATE);
    }
  });

  it("keeps the unknown-trade fallback at or under the ceiling", () => {
    expect(DEFAULT_EXPENSE_RATE).toBeLessThanOrEqual(MAX_DEFAULT_EXPENSE_RATE);
  });
});

describe("calculateRefund", () => {
  it("computes a typical plumber refund with all defaults", () => {
    const r = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      trade: "plumber",
    });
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
    const r = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      trade: "plumber",
    });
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

  it("honours an explicit expenseRate below the ceiling", () => {
    // expenseRate 0.22 overrides the plumber table rate (0.25): 40k×0.22 = 8,800.
    const r = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      expenseRate: 0.22,
      trade: "plumber",
    });
    expect(r.breakdown.expenses).toBe(8_800);
    // Still a defaulted figure (rate-sourced), just from a different rate.
    expect(r.expensesWereDefaulted).toBe(true);
  });

  it("clamps an explicit expenseRate to the ceiling", () => {
    // A caller cannot default a subbie above MAX_DEFAULT_EXPENSE_RATE: 0.4 is
    // clamped to 0.25, so expenses are 40k×0.25 = 10,000, not 16,000.
    const r = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      expenseRate: 0.4,
      trade: "plumber",
    });
    expect(r.breakdown.expenses).toBe(40_000 * MAX_DEFAULT_EXPENSE_RATE);
    expect(r.expensesWereDefaulted).toBe(true);
  });

  it("leaves a user-entered annualExpenses above the ceiling uncapped", () => {
    // The ceiling governs DEFAULTS only — a subbie's own figure is theirs to
    // state, even at 40% of income. Bounded by the labour base, not the rate.
    const r = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      annualExpenses: 16_000,
      trade: "plumber",
    });
    expect(r.breakdown.expenses).toBe(16_000);
    expect(r.expensesWereDefaulted).toBe(false);
  });

  it("omitting expenseRate reproduces the trade-average result (no regression)", () => {
    const withRate = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      // Pass the table rate explicitly…
      expenseRate: 0.25,
      trade: "plumber",
    });
    const withoutRate = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      trade: "plumber",
    });
    expect(withRate).toEqual(withoutRate);
  });

  it("ignores expenseRate when annualExpenses is given explicitly", () => {
    const r = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      annualExpenses: 5_000,
      expenseRate: 0.4, // must be ignored — user entered a figure
      trade: "plumber",
    });
    expect(r.breakdown.expenses).toBe(5_000);
    expect(r.expensesWereDefaulted).toBe(false);
  });

  it("flags no refund when tax due exceeds CIS withheld", () => {
    const r = calculateRefund({
      totalPaidBeforeDeductions: 100_000,
      trade: "plumber",
    });
    expect(r.noRefundDue).toBe(true);
    expect(r.central).toBe(0);
    expect(r.low).toBe(0);
    expect(r.high).toBe(0);
    expect(r.breakdown.refund).toBeLessThan(0); // underlying maths preserved
  });

  it("returns the full CIS amount when profit is below the personal allowance", () => {
    const r = calculateRefund({
      totalPaidBeforeDeductions: 15_000,
      trade: "plumber",
    });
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
    const r = calculateRefund({
      totalPaidBeforeDeductions: 0,
      trade: "plumber",
    });
    expect(r.central).toBe(0);
    expect(r.noRefundDue).toBe(true);
    expect(r.breakdown.profit).toBe(0);
  });

  it("throws on invalid total", () => {
    expect(() =>
      calculateRefund({ totalPaidBeforeDeductions: -1, trade: "plumber" }),
    ).toThrow();
    expect(() =>
      calculateRefund({
        totalPaidBeforeDeductions: Number.NaN,
        trade: "plumber",
      }),
    ).toThrow();
  });

  it("defaults materials to zero when not supplied", () => {
    const r = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      trade: "plumber",
    });
    expect(r.breakdown.materials).toBe(0);
    expect(r.breakdown.cisDeducted).toBe(8_000); // full 20% × total
  });

  it("applies the defaulted trade % to the labour base and deducts materials from profit (Aaron 2025/26)", () => {
    const r = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      materials: 10_000,
      trade: "plumber",
    });
    // labourBase = 30,000.
    // CIS base is 30,000 → 20% = 6,000 (vs 8,000 on the full total).
    expect(r.breakdown.materials).toBe(10_000);
    expect(r.breakdown.cisDeducted).toBe(6_000);
    expect(r.cisWasDefaulted).toBe(true);
    // Trade % is labour-only: 30,000 × 25% = 7,500 (NOT 40,000 × 25%).
    expect(r.breakdown.expenses).toBe(7_500);
    // Materials are a separate allowable expense → deducted from profit exactly
    // once: 40,000 − 7,500 − 10,000 = 22,500.
    expect(r.breakdown.profit).toBe(22_500);
    // incomeTax (22,500 − 12,570) @ 20% = 1,986 ; class4 9,930 @ 6% = 595.8
    expect(r.breakdown.incomeTax).toBe(1_986);
    expect(r.breakdown.class4Nic).toBe(596);
    expect(r.breakdown.taxDue).toBe(Math.round(1_986 + 595.8)); // 2,582
    // refund = 6,000 − 2,581.8 = 3,418.2
    expect(r.breakdown.refund).toBe(3_418);
    expect(r.central).toBe(3_418);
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

  it("regression: with no materials, labourBase === total and the all-defaults result is unchanged", () => {
    const withZero = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      materials: 0,
      trade: "plumber",
    });
    const withoutMaterials = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      trade: "plumber",
    });
    // labourBase === total, so the trade % is on the full total and
    // separatelyDeductibleMaterials is 0 → behaviour identical to pre-change.
    expect(withZero).toEqual(withoutMaterials);
    expect(withZero.breakdown.materials).toBe(0);
    expect(withZero.breakdown.expenses).toBe(10_000); // 40,000 × 25%
    expect(withZero.breakdown.profit).toBe(30_000); // total − expenses (no materials)
  });

  it("deducts user-entered materials on top of user-entered expenses when materialsAlreadyClaimed is false", () => {
    const r = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      materials: 10_000,
      annualExpenses: 5_000,
      materialsAlreadyClaimed: false,
      trade: "plumber",
    });
    expect(r.expensesWereDefaulted).toBe(false);
    expect(r.breakdown.expenses).toBe(5_000); // user figure, not folded with materials
    // Materials deducted separately on top: 40,000 − 5,000 − 10,000 = 25,000.
    expect(r.breakdown.profit).toBe(25_000);
  });

  it("does NOT deduct materials again when materialsAlreadyClaimed is true (user folded them into annualExpenses)", () => {
    const claimed = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      materials: 10_000,
      annualExpenses: 5_000,
      materialsAlreadyClaimed: true,
      trade: "plumber",
    });
    // Flag set + user-entered expenses → materials are already inside the 5,000,
    // so they are NOT deducted a second time: profit = total − annualExpenses.
    expect(claimed.breakdown.profit).toBe(35_000); // 40,000 − 5,000
    // Versus the materialsAlreadyClaimed=false case, the flag raises profit by the
    // materials amount (no double-count) — proving it is meaningful, not a no-op.
    const notClaimed = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      materials: 10_000,
      annualExpenses: 5_000,
      materialsAlreadyClaimed: false,
      trade: "plumber",
    });
    expect(claimed.breakdown.profit - notClaimed.breakdown.profit).toBe(10_000);
  });

  it("ignores materialsAlreadyClaimed when expenses are defaulted (trade % is labour-only, never includes materials)", () => {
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
    // The flag only short-circuits user-entered expenses. Defaulted trade %
    // expenses exclude materials by definition, so materials are still deducted
    // separately and the flag changes nothing here.
    expect(claimed).toEqual(base);
    expect(claimed.breakdown.profit).toBe(22_500);
  });

  it("takes the defaulted CIS off the labour element only (DEFAULT_CIS_RATE × (total − materials))", () => {
    const r = calculateRefund({
      totalPaidBeforeDeductions: 50_000,
      materials: 20_000,
      trade: "plumber",
    });
    // labourBase = 30,000 → 20% = 6,000.
    expect(r.cisWasDefaulted).toBe(true);
    expect(r.breakdown.cisDeducted).toBe(6_000);
  });

  it("caps labour-side expenses at the labour base and floors profit at zero", () => {
    const r = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      materials: 15_000, // labourBase = 25,000
      annualExpenses: 50_000, // absurd — capped to labourBase (25,000)
      materialsAlreadyClaimed: false,
      trade: "plumber",
    });
    expect(r.breakdown.expenses).toBe(25_000); // capped at labourBase, not total
    // profit = 40,000 − 25,000 − 15,000 = 0 (floored, not negative).
    expect(r.breakdown.profit).toBe(0);
    expect(r.breakdown.taxDue).toBe(0);
    expect(r.noRefundDue).toBe(false); // CIS still withheld on labour, tax due 0
  });

  it("ignores capital-item figures — assets are capture-only and never enter the calculation", () => {
    // Capital assets (van, large tools) have no single tax treatment, so they must
    // NOT be inputs to the engine. They aren't on RefundInput; attaching them via a
    // widened cast asserts the engine ignores them and produces an identical result.
    // If someone ever wires an asset field into RefundInput and lets it move
    // profit/refund, this guard fails.
    const base: RefundInput = {
      totalPaidBeforeDeductions: 40_000,
      trade: "plumber",
    };
    const withAssets = {
      ...base,
      assetPurchases: 12_000,
      assetDisposals: 3_000,
    } as RefundInput;
    expect(calculateRefund(withAssets)).toEqual(calculateRefund(base));
  });
});

describe("multiYearBandFor", () => {
  it("multiplies the single-year midpoint by the configured multiplier and spread", () => {
    // Defaults: ×4, ±15%, round to £100.
    // midpoint (3,000 + 4,000)/2 = 3,500 → ×4 = 14,000
    // low  14,000 × 0.85 = 11,900 → £11,900
    // high 14,000 × 1.15 = 16,100 → £16,100
    expect(multiYearBandFor(3_000, 4_000)).toEqual({
      low: 11_900,
      high: 16_100,
    });
  });

  it("keys off the midpoint, not low/high multiplied separately", () => {
    // Asymmetric input: midpoint (0 + 4,000)/2 = 2,000 → ×4 = 8,000.
    // low 8,000 × 0.85 = 6,800 ; high 8,000 × 1.15 = 9,200 (both already £100-round).
    // Multiplying low/high separately would give a wildly wider 0–18,400 band.
    expect(multiYearBandFor(0, 4_000)).toEqual({ low: 6_800, high: 9_200 });
  });

  it("never returns a negative low bound", () => {
    const band = multiYearBandFor(0, 80); // tiny midpoint → tiny band
    expect(band).not.toBeNull();
    expect((band as { low: number }).low).toBeGreaterThanOrEqual(0);
  });

  it("returns null when the single-year range is zero (no refund → no band)", () => {
    expect(multiYearBandFor(0, 0)).toBeNull();
  });
});

// Config-driven behaviour: multiYearBand is a top-level `as const`, so we mock the
// rates module and re-import the engine to flow a changed value through the
// function. Each test resets the module graph so the real config is untouched.
describe("multiYearBandFor — config-driven", () => {
  afterEach(() => {
    vi.doUnmock("@/config/tax-rates");
    vi.resetModules();
  });

  async function withBandConfig(overrides: Record<string, unknown>) {
    vi.resetModules();
    vi.doMock("@/config/tax-rates", async () => {
      const actual =
        await vi.importActual<typeof import("@/config/tax-rates")>(
          "@/config/tax-rates",
        );
      return {
        ...actual,
        multiYearBand: { ...actual.multiYearBand, ...overrides },
      };
    });
    return (await import("./calculator")).multiYearBandFor;
  }

  it("returns null when disabled", async () => {
    const fn = await withBandConfig({ enabled: false });
    expect(fn(3_000, 4_000)).toBeNull();
  });

  it("flows a changed multiplier (default 4 → 3) through", async () => {
    const fn = await withBandConfig({ multiplier: 3 });
    // midpoint 3,500 × 3 = 10,500 → low ×0.85 = 8,925 → £8,900 ; high ×1.15 = 12,075 → £12,100
    expect(fn(3_000, 4_000)).toEqual({ low: 8_900, high: 12_100 });
  });

  it("flows a changed spread (0.15 → 0.25) through", async () => {
    const fn = await withBandConfig({ spread: 0.25 });
    // midpoint 3,500 × 4 = 14,000 → low ×0.75 = 10,500 ; high ×1.25 = 17,500
    expect(fn(3_000, 4_000)).toEqual({ low: 10_500, high: 17_500 });
  });
});

describe("shouldShowLowFigureNudge", () => {
  // Defaults: enabled, threshold £300, basis "midpoint".
  it("fires when the basis value is below the threshold", () => {
    // midpoint (200 + 300)/2 = 250 < 300
    expect(shouldShowLowFigureNudge(200, 300)).toBe(true);
  });

  it("does not fire when the basis value is at or above the threshold", () => {
    // midpoint (300 + 400)/2 = 350 ≥ 300
    expect(shouldShowLowFigureNudge(300, 400)).toBe(false);
  });
});

// Config-driven: lowFigureNudge is a top-level `as const`, so mock the rates
// module and re-import the engine to flow a changed value through. Each test
// resets the module graph so the real config is untouched.
describe("shouldShowLowFigureNudge — config-driven", () => {
  afterEach(() => {
    vi.doUnmock("@/config/tax-rates");
    vi.resetModules();
  });

  async function withNudgeConfig(overrides: Record<string, unknown>) {
    vi.resetModules();
    vi.doMock("@/config/tax-rates", async () => {
      const actual =
        await vi.importActual<typeof import("@/config/tax-rates")>(
          "@/config/tax-rates",
        );
      return {
        ...actual,
        lowFigureNudge: { ...actual.lowFigureNudge, ...overrides },
      };
    });
    return (await import("./calculator")).shouldShowLowFigureNudge;
  }

  // For input (200, 500): low = 200, midpoint = 350, high = 500. Threshold £300.
  it("uses the low bound when basis is 'low'", async () => {
    const fn = await withNudgeConfig({ basis: "low" });
    expect(fn(200, 500)).toBe(true); // 200 < 300
  });

  it("uses the midpoint when basis is 'midpoint'", async () => {
    const fn = await withNudgeConfig({ basis: "midpoint" });
    expect(fn(200, 500)).toBe(false); // 350 ≥ 300
  });

  it("uses the high bound when basis is 'high'", async () => {
    const fn = await withNudgeConfig({ basis: "high" });
    expect(fn(200, 500)).toBe(false); // 500 ≥ 300
  });

  it("returns false when disabled, regardless of figure", async () => {
    const fn = await withNudgeConfig({ enabled: false });
    expect(fn(0, 0)).toBe(false);
  });
});
