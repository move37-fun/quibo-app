import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_EXPENSE_RATE,
  INCOME_TAX_BANDS,
  incomeTaxBandsFor,
  isSupportedTaxRegion,
  MAX_DEFAULT_EXPENSE_RATE,
  PERSONAL_ALLOWANCE,
  SCOTTISH_INCOME_TAX_BANDS,
  SCOTTISH_RATES_SIGNED_OFF,
  type TaxBand,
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

  it("applies the defaulted trade % to the labour base, and does NOT deduct materials from profit (Aaron 2026-08-13)", () => {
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
    // Materials are NOT an allowable expense — a CIS voucher's materials line is
    // not evidence the money was spent. profit = 40,000 − 7,500 = 32,500.
    // Under the old (pre-2026-08-13) treatment this was 22,500.
    expect(r.breakdown.profit).toBe(32_500);
    // incomeTax (32,500 − 12,570) @ 20% = 3,986 ; class4 19,930 @ 6% = 1,195.8
    expect(r.breakdown.incomeTax).toBe(3_986);
    expect(r.breakdown.class4Nic).toBe(1_196);
    expect(r.breakdown.taxDue).toBe(Math.round(3_986 + 1_195.8)); // 5,182
    // refund = 6,000 − 5,181.8 = 818.2. Materially smaller than the 3,418 the old
    // treatment produced — this is the headline number getting more defensible.
    expect(r.breakdown.refund).toBe(818);
    expect(r.central).toBe(818);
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
    // labourBase === total, so the trade % is on the full total.
    expect(withZero).toEqual(withoutMaterials);
    expect(withZero.breakdown.materials).toBe(0);
    expect(withZero.breakdown.expenses).toBe(10_000); // 40,000 × 25%
    expect(withZero.breakdown.profit).toBe(30_000); // total − expenses
  });

  // --- Materials are NOT a cost (Aaron, 2026-08-13). ---
  // A materials line on a CIS statement is not evidence that money was spent, so
  // it must never reduce profit. These three tests pin that from both directions:
  // it is excluded from profit, it still sets the labour base, and it stays in
  // turnover. Between them they make the old treatment un-restorable silently.

  it("does NOT deduct materials from profit, even alongside user-entered expenses", () => {
    const r = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      materials: 10_000,
      annualExpenses: 5_000,
      trade: "plumber",
    });
    expect(r.expensesWereDefaulted).toBe(false);
    expect(r.breakdown.expenses).toBe(5_000); // the user's figure, used as-is
    // profit = total − expenses ONLY. The 10,000 of materials is not subtracted:
    // 40,000 − 5,000 = 35,000. Under the old treatment this was 25,000.
    expect(r.breakdown.profit).toBe(35_000);
  });

  it("makes a materials figure LOWER the refund, never raise it (the conservative direction)", () => {
    const withMaterials = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      materials: 10_000,
      annualExpenses: 5_000,
      trade: "plumber",
    });
    const withoutMaterials = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      annualExpenses: 5_000,
      trade: "plumber",
    });
    // Same profit either way — materials touch neither side of the profit line
    // once they stop being a cost.
    expect(withMaterials.breakdown.profit).toBe(
      withoutMaterials.breakdown.profit,
    );
    // But materials DO shrink the labour base, so the defaulted CIS withheld is
    // smaller — which lowers the refund. The refund must never come out higher
    // for declaring materials; that is the direction Aaron's ruling protects.
    expect(withMaterials.central).toBeLessThan(withoutMaterials.central);
  });

  it("still uses materials to set the labour base for the defaulted trade expense rate", () => {
    const r = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      materials: 10_000,
      trade: "plumber",
    });
    // labourBase = 40,000 − 10,000 = 30,000; trade % is labour-only → 25% of
    // 30,000 = 7,500. This is the surviving use of the materials figure.
    expect(r.expensesWereDefaulted).toBe(true);
    expect(r.breakdown.expenses).toBe(7_500);
    // profit = 40,000 − 7,500 = 32,500. Materials stay in turnover (Aaron,
    // question 5), so `total` is unreduced.
    expect(r.breakdown.profit).toBe(32_500);
    expect(r.breakdown.totalPaidBeforeDeductions).toBe(40_000);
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

  it("caps labour-side expenses at the labour base", () => {
    const r = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      materials: 15_000, // labourBase = 25,000
      annualExpenses: 50_000, // absurd — capped to labourBase (25,000)
      trade: "plumber",
    });
    expect(r.breakdown.expenses).toBe(25_000); // capped at labourBase, not total
    // profit = 40,000 − 25,000 = 15,000. Note this no longer floors at zero once
    // materials stop being deducted: the cap holds expenses to the labour
    // element, so profit can never fall below the materials figure. That is the
    // conservative direction — an absurd expenses claim can't wipe out the tax
    // due on the materials element of turnover.
    expect(r.breakdown.profit).toBe(15_000);
  });

  it("still floors profit at zero when an absurd expenses figure meets no materials", () => {
    const r = calculateRefund({
      totalPaidBeforeDeductions: 40_000,
      annualExpenses: 50_000, // absurd — capped to labourBase, which is total here
      trade: "plumber",
    });
    expect(r.breakdown.expenses).toBe(40_000);
    expect(r.breakdown.profit).toBe(0); // floored, not negative
    expect(r.breakdown.taxDue).toBe(0);
    expect(r.noRefundDue).toBe(false); // CIS still withheld, tax due 0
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

/* ------------------------------------------------------------------ */
/* Scottish income tax (devolved)                                      */
/* ------------------------------------------------------------------ */

describe("income tax band tables", () => {
  // Six bands are far easier to fat-finger than three, and a gap or overlap
  // wouldn't throw — `applyBands` would just silently under- or double-charge a
  // slice. So the SHAPE is asserted directly rather than inferred from sampled
  // figures.
  const tables: [string, readonly TaxBand[]][] = [
    ["rest of UK", INCOME_TAX_BANDS],
    ["Scotland", SCOTTISH_INCOME_TAX_BANDS],
  ];

  for (const [name, bands] of tables) {
    it(`${name}: starts at 0, is contiguous, and ends uncapped`, () => {
      expect(bands[0]?.from).toBe(0);
      expect(bands.at(-1)?.to).toBeNull();
      for (let i = 1; i < bands.length; i++) {
        // Every band must start exactly where the previous one stopped — a gap
        // leaves a slice untaxed, an overlap taxes it twice.
        expect(bands[i]?.from, `${name} band ${i} is not contiguous`).toBe(
          bands[i - 1]?.to,
        );
      }
    });

    it(`${name}: charges a strictly higher rate in each successive band`, () => {
      for (let i = 1; i < bands.length; i++) {
        expect(
          bands[i]?.rate,
          `${name} band ${i} does not increase`,
        ).toBeGreaterThan(bands[i - 1]?.rate as number);
      }
    });
  }
});

describe("the Scottish table's arithmetic", () => {
  // Asserted against the TABLE through `applyBands`, not through `incomeTaxOn`, so
  // these hand-computed figures stay under test while the sign-off gate is closed and
  // `incomeTaxOn` serves rUK bands to everyone. A fat-fingered band still fails here,
  // which is what makes reopening the gate a safe one-line flip.
  it("applies the starter/basic/intermediate bands below the higher threshold", () => {
    // £30,000 profit → taxable 30,000 − 12,570 = 17,430
    //   starter        2,827 @ 19% =   537.13
    //   basic         12,094 @ 20% = 2,418.80  (14,921 − 2,827)
    //   intermediate   2,509 @ 21% =   526.89  (17,430 − 14,921)
    expect(applyBands(17_430, SCOTTISH_INCOME_TAX_BANDS)).toBeCloseTo(3_482.82);
  });

  it("reaches the 42% higher band above £43,662 gross", () => {
    // £45,000 profit → taxable 32,430
    //   537.13 + 2,418.80
    //   intermediate 16,171 @ 21% = 3,395.91  (31,092 − 14,921)
    //   higher        1,338 @ 42% =   561.96  (32,430 − 31,092)
    expect(applyBands(32_430, SCOTTISH_INCOME_TAX_BANDS)).toBeCloseTo(6_913.8);
  });
});

describe("incomeTaxOn — region routing", () => {
  it("serves Scotland whichever table the gate currently allows", () => {
    // TRACKS the flag rather than branching on it, for the reason spelled out on the
    // gate test below: an `if (SIGNED_OFF)` body silently stops asserting when it flips.
    expect(incomeTaxOn(32_430, "scotland")).toBeCloseTo(
      SCOTTISH_RATES_SIGNED_OFF ? 6_913.8 : 6_486,
    );
  });

  it("defaults to rest-of-UK bands when no region is given", () => {
    // The optional trailing parameter is what keeps every pre-existing caller
    // (config/sa110-boxes.ts among them) on its previous behaviour.
    expect(incomeTaxOn(32_430)).toBe(incomeTaxOn(32_430, "rest_of_uk"));
    expect(incomeTaxOn(32_430)).toBeCloseTo(6_486); // 32,430 @ 20%
  });
});

describe("Scotland vs rest of UK — the crossover", () => {
  // Scottish tax is LOWER on modest profits and HIGHER above the crossover, so
  // "Scotland pays more" is only true past this point. The exact figure matters:
  // it is where the Scottish estimate stops flattering and starts over-promising.
  //   rUK:      0.20 × T
  //   Scotland: 0.21 × T − 177.48   (for T inside the intermediate band)
  //   equal when 0.01 × T = 177.48  ⇒  T = 17,748 taxable = £30,318 profit
  //
  // Compared table-to-table through `applyBands` so the crossover stays asserted while
  // the gate is closed: it is the figure that quantifies what closing the gate COSTS a
  // Scottish subbie, so it must not stop being checked at the moment it starts biting.
  const CROSSOVER_TAXABLE = 17_748;
  const scottish = (taxable: number) =>
    applyBands(taxable, SCOTTISH_INCOME_TAX_BANDS);
  const restOfUk = (taxable: number) => applyBands(taxable, INCOME_TAX_BANDS);

  it("charges exactly the same at the crossover", () => {
    expect(scottish(CROSSOVER_TAXABLE)).toBeCloseTo(
      restOfUk(CROSSOVER_TAXABLE),
    );
    expect(scottish(CROSSOVER_TAXABLE)).toBeCloseTo(3_549.6);
  });

  it("charges LESS below the crossover and MORE above it", () => {
    expect(scottish(CROSSOVER_TAXABLE - 1_000)).toBeLessThan(
      restOfUk(CROSSOVER_TAXABLE - 1_000),
    );
    expect(scottish(CROSSOVER_TAXABLE + 1_000)).toBeGreaterThan(
      restOfUk(CROSSOVER_TAXABLE + 1_000),
    );
  });
});

describe("calculateRefund — the allowance is reported, not just applied", () => {
  // James's 8 Sep 2026 report read the result panel as taxing the whole profit,
  // because the panel showed only `profit` and called it "Taxable profit". The
  // allowance WAS applied; it just wasn't visible. These pin the two fields the
  // panel now renders, so the figure it shows can never drift from the figure
  // income tax was actually charged on.
  const base = {
    totalPaidBeforeDeductions: 43_200,
    annualExpenses: 10_800,
    trade: "plumber",
  } satisfies RefundInput;

  it("reports the allowance and the income actually taxed", () => {
    const { breakdown } = calculateRefund(base);
    expect(breakdown.profit).toBe(32_400);
    expect(breakdown.personalAllowance).toBe(PERSONAL_ALLOWANCE);
    // 32,400 − 12,570. This is the figure the panel's "Taxable income" row shows.
    expect(breakdown.taxableIncome).toBe(19_830);
    // …and the one income tax was charged on: 19,830 @ 20% = 3,966.
    expect(breakdown.incomeTax).toBe(3_966);
  });

  it("keeps taxableIncome consistent with incomeTax", () => {
    // The invariant behind the panel: what we display as taxed must BE what was
    // taxed. Anything that changes one and not the other fails here.
    const { breakdown } = calculateRefund(base);
    expect(breakdown.taxableIncome).toBe(
      Math.max(0, breakdown.profit - breakdown.personalAllowance),
    );
    expect(breakdown.incomeTax).toBe(
      incomeTaxOn(breakdown.taxableIncome, breakdown.region),
    );
  });

  it("does NOT charge Class 4 NIC on the post-allowance figure", () => {
    // The trap the new field creates: Class 4 bands run against `profit` and carry
    // their own lower profits limit, so charging them on `taxableIncome` would
    // deduct the allowance twice. At 2025/26 rates the two bases coincide, which
    // is exactly why this needs pinning — the bug would be invisible in the total.
    const { breakdown } = calculateRefund(base);
    // Rounded on the way onto the breakdown, so round the helper too — the point
    // is the BASE it was charged on, not the rounding.
    expect(breakdown.class4Nic).toBe(Math.round(class4NicOn(breakdown.profit)));
    // 19,830 @ 6% = 1,189.80 → 1,190, and the panel's total stays £5,156.
    expect(breakdown.class4Nic).toBe(1_190);
    expect(breakdown.taxDue).toBe(5_156);
  });

  it("floors taxableIncome at zero below the allowance", () => {
    // A subbie under the allowance owes no income tax; the panel must not show a
    // negative "Taxable income".
    const { breakdown } = calculateRefund({
      ...base,
      totalPaidBeforeDeductions: 10_000,
      annualExpenses: 0,
    });
    expect(breakdown.taxableIncome).toBe(0);
    expect(breakdown.incomeTax).toBe(0);
  });
});

describe("calculateRefund — region", () => {
  const base = {
    totalPaidBeforeDeductions: 45_000,
    annualExpenses: 0,
    cisDeducted: 12_000,
    trade: "plumber",
  } satisfies RefundInput;

  it("charges the same Class 4 NIC in both regions — NIC is reserved", () => {
    // National Insurance is NOT devolved, and `class4NicOn` deliberately takes no
    // region. This asserts the consequence end-to-end, so wiring a region into
    // NIC later fails here rather than quietly inventing a Scottish NIC rate.
    // (45,000 − 12,570) @ 6% = 1,945.80 → 1,946, whichever region.
    const scotland = calculateRefund({ ...base, region: "scotland" });
    const restOfUk = calculateRefund({ ...base, region: "rest_of_uk" });
    expect(scotland.breakdown.class4Nic).toBe(1_946);
    expect(restOfUk.breakdown.class4Nic).toBe(scotland.breakdown.class4Nic);
  });

  it("returns a SMALLER refund in Scotland only while the gate is open", () => {
    // profit 45,000; taxable 32,430; class 4 = 1,945.80 in both regions.
    //   rUK      6,486.00 + 1,945.80 = 8,431.80 → refund 12,000 − that = 3,568.20
    //   Scotland 6,913.80 + 1,945.80 = 8,859.60 → refund               = 3,140.40
    //
    // The gap tracks the gate: £428 open, £0 closed. £428 is therefore both what the
    // Scottish bands fixed AND what we go back to over-promising while they are gated
    // off — the accepted cost recorded on SCOTTISH_RATES_SIGNED_OFF. Asserting it in
    // both states is what keeps that cost visible instead of quietly becoming normal.
    const scotland = calculateRefund({ ...base, region: "scotland" });
    const restOfUk = calculateRefund({ ...base, region: "rest_of_uk" });

    expect(restOfUk.breakdown.incomeTax).toBe(6_486);
    expect(restOfUk.central).toBe(3_568);
    expect(scotland.breakdown.incomeTax).toBe(
      SCOTTISH_RATES_SIGNED_OFF ? 6_914 : 6_486,
    );
    expect(scotland.central).toBe(SCOTTISH_RATES_SIGNED_OFF ? 3_140 : 3_568);
    expect(restOfUk.central - scotland.central).toBe(
      SCOTTISH_RATES_SIGNED_OFF ? 428 : 0,
    );
  });

  it("is unchanged when no region is given", () => {
    // The regression guard. Every call site that predates the region question
    // must produce exactly what it did before, or this change isn't additive.
    expect(calculateRefund(base)).toEqual(
      calculateRefund({ ...base, region: "rest_of_uk" }),
    );
  });

  it("echoes the region it used back on the breakdown", () => {
    // Otherwise a stored or logged estimate can't say which table produced it.
    expect(calculateRefund(base).breakdown.region).toBe("rest_of_uk");
    expect(
      calculateRefund({ ...base, region: "scotland" }).breakdown.region,
    ).toBe("scotland");
  });
});

describe("incomeTaxBandsFor — the sign-off gate", () => {
  it("hands out the Scottish table only while the gate is open", () => {
    // ONE unconditional assertion that TRACKS the flag, rather than an
    // `if (SIGNED_OFF)` body that would silently stop asserting when it flips.
    expect(incomeTaxBandsFor("scotland")).toBe(
      SCOTTISH_RATES_SIGNED_OFF ? SCOTTISH_INCOME_TAX_BANDS : INCOME_TAX_BANDS,
    );
  });

  it("always hands rest-of-UK the rest-of-UK table", () => {
    // Not gated — closing the gate must never disturb the majority path.
    expect(incomeTaxBandsFor("rest_of_uk")).toBe(INCOME_TAX_BANDS);
  });
});

describe("isSupportedTaxRegion — the customer-facing refusal", () => {
  it("supports Scotland exactly when the gate is open, and never otherwise", () => {
    // DERIVED from the same flag as incomeTaxBandsFor, not a second constant. Two
    // independent switches could disagree, and the dangerous disagreement is silent:
    // refusing to estimate for a Scottish subbie while still preparing them a return
    // computed on rUK bands. This assertion is what holds them together.
    expect(isSupportedTaxRegion("scotland")).toBe(SCOTTISH_RATES_SIGNED_OFF);
  });

  it("always supports rest-of-UK", () => {
    // England, Wales and NI share the rUK table, which is signed off, so this must
    // never depend on the Scottish gate.
    expect(isSupportedTaxRegion("rest_of_uk")).toBe(true);
  });

  it("is the OPPOSITE of incomeTaxBandsFor's fallback, on purpose", () => {
    // incomeTaxBandsFor degrades a closed gate to rUK bands so internal callers always
    // get an answer; isSupportedTaxRegion exists so customer-facing surfaces can refuse
    // to answer instead. If someone "simplifies" the predicate to read the band table
    // (`incomeTaxBandsFor(r) === SCOTTISH_INCOME_TAX_BANDS` would look equivalent) this
    // still passes — but if they invert the fallback so a closed gate throws or returns
    // Scottish bands, this pins the intended asymmetry.
    if (SCOTTISH_RATES_SIGNED_OFF) return;
    expect(incomeTaxBandsFor("scotland")).toBe(INCOME_TAX_BANDS);
    expect(isSupportedTaxRegion("scotland")).toBe(false);
  });
});
