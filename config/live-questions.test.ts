import { describe, expect, it } from "vitest";
import {
  canonicalTaxYear,
  MILEAGE_RATE_TIERS_BY_TAX_YEAR,
  MILEAGE_RATES_SIGNED_OFF_TAX_YEARS,
  mileageClaimPence,
  mileageRatesSignedOff,
  mileageRateTiersFor,
  tieredMileagePence,
} from "./live-questions";

/** The one year Aaron has confirmed, and the only year Quibo files today. */
const SIGNED_YEAR = "2025/26";

describe("tieredMileagePence", () => {
  // Pure arithmetic, gate-independent — so these assertions do real work TODAY
  // and keep doing it after sign-off.

  it("tiers the rate rather than applying one band to the whole distance", () => {
    // HMRC pays 45p for the FIRST 10,000 miles and 25p after — not 25p on
    // everything once you cross. A band-lookup implementation under-claims by
    // £2,000 at 12,000 miles, which nothing on the page would show.
    expect(tieredMileagePence(12_000, SIGNED_YEAR)).toBe(
      10_000 * 45 + 2_000 * 25,
    );
  });

  it("stays in the first tier below the threshold", () => {
    expect(tieredMileagePence(4_000, SIGNED_YEAR)).toBe(4_000 * 45);
  });

  it("is exact at the tier boundary", () => {
    // Off-by-one here silently misprices every high-mileage claim.
    expect(tieredMileagePence(10_000, SIGNED_YEAR)).toBe(10_000 * 45);
    expect(tieredMileagePence(10_001, SIGNED_YEAR)).toBe(10_000 * 45 + 25);
  });

  it("rejects a negative or non-finite distance rather than claiming it", () => {
    expect(tieredMileagePence(-1, SIGNED_YEAR)).toBeNull();
    expect(tieredMileagePence(Number.NaN, SIGNED_YEAR)).toBeNull();
  });

  it("withholds for a year we hold no rates for, rather than defaulting", () => {
    // A subbie may claim four years back, and only one year's figures exist.
    // Falling back to the nearest year we happen to have is how a 2022/23 claim
    // gets 2025/26 rates and still renders perfectly.
    expect(tieredMileagePence(5_000, "2022/23")).toBeNull();
    expect(tieredMileagePence(5_000, "2026/27")).toBeNull();
    expect(tieredMileagePence(5_000, "")).toBeNull();
  });
});

describe("tax-year notation", () => {
  it("accepts the dash notation the form-year constants use", () => {
    // The calculator's Select produces "2025/26" while SA_PDF_TEMPLATE_VERSION
    // and SA103S_FORM_VERSION use "2025-26". A naive === between them rejects
    // the one year we actually support — the trap already recorded in CLAUDE.md.
    expect(canonicalTaxYear("2025-26")).toBe(SIGNED_YEAR);
    expect(mileageRateTiersFor("2025-26")).toEqual(
      mileageRateTiersFor(SIGNED_YEAR),
    );
    expect(mileageClaimPence(5_000, "2025-26")).toBe(
      mileageClaimPence(5_000, SIGNED_YEAR),
    );
  });

  it("tolerates surrounding whitespace", () => {
    expect(canonicalTaxYear("  2025/26 ")).toBe(SIGNED_YEAR);
  });
});

describe("the sign-off gate", () => {
  it("confirms the year Aaron signed off, and computes an amount for it", () => {
    // Aaron confirmed 45p/25p for 2025/26 on 2026-08-10. Before that this
    // returned null for every input; the flip is the point of this test.
    expect(mileageRatesSignedOff(SIGNED_YEAR)).toBe(true);
    expect(mileageClaimPence(12_000, SIGNED_YEAR)).toBe(
      10_000 * 45 + 2_000 * 25,
    );
  });

  it("never lets an amount out for a year that is not signed off", () => {
    // ONE UNCONDITIONAL assertion, following the form and the reasoning in
    // config/expense-categories.test.ts: `if (FLAG) { expect(...) }` asserts
    // nothing while the flag is false, so it reports green for its whole useful
    // life and only starts working on the commit that needs it already
    // trustworthy. This form always evaluates, and it now guards every year
    // rather than one global boolean.
    const unsignedYears = ["2024/25", "2023/24", "2022/23", "2026/27"];
    const leaked = unsignedYears.filter(
      (year) =>
        !mileageRatesSignedOff(year) && mileageClaimPence(5_000, year) !== null,
    );
    expect(leaked).toEqual([]);
  });

  it("holds no rates for 2026/27, so the 55p change cannot be switched on", () => {
    // The rates changed to 55p/25p from 6 April 2026. We file 2025/26 DURING
    // 2026/27, so gov.uk now shows 55p as current and someone re-checking our
    // figures would "correct" 45p to a number that is wrong on every return we
    // produce. Absent data is what makes that correction impossible to make
    // quietly — it would have to be added, and adding it needs Aaron.
    expect(MILEAGE_RATE_TIERS_BY_TAX_YEAR["2026/27"]).toBeUndefined();
    expect(mileageRatesSignedOff("2026/27")).toBe(false);
  });

  it("signs off no year whose rates are missing", () => {
    // A year in the signed-off list with no tiers behind it reads as "confirmed"
    // at every call site while silently withholding — a gate that looks open and
    // is not. Fail loudly here instead.
    const signedWithoutRates = MILEAGE_RATES_SIGNED_OFF_TAX_YEARS.filter(
      (year) => mileageRateTiersFor(year) === null,
    );
    expect(signedWithoutRates).toEqual([]);
  });

  it("covers mileage from the first mile with no gap at the bottom", () => {
    // A gap would silently drop the first N miles of every claim.
    for (const tiers of Object.values(MILEAGE_RATE_TIERS_BY_TAX_YEAR)) {
      expect(tiers[0]?.throughMiles).toBe(10_000);
    }
  });
});
