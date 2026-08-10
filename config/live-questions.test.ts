import { describe, expect, it } from "vitest";
import {
  MILEAGE_RATE_TIERS,
  MILEAGE_RATES_SIGNED_OFF,
  mileageClaimPence,
  tieredMileagePence,
} from "./live-questions";

describe("tieredMileagePence", () => {
  // Pure arithmetic, gate-independent — so these assertions do real work TODAY
  // and keep doing it after sign-off.

  it("tiers the rate rather than applying one band to the whole distance", () => {
    // HMRC pays 45p for the FIRST 10,000 miles and 25p after — not 25p on
    // everything once you cross. A band-lookup implementation under-claims by
    // £2,000 at 12,000 miles, which nothing on the page would show.
    expect(tieredMileagePence(12_000)).toBe(10_000 * 45 + 2_000 * 25);
  });

  it("stays in the first tier below the threshold", () => {
    expect(tieredMileagePence(4_000)).toBe(4_000 * 45);
  });

  it("is exact at the tier boundary", () => {
    // Off-by-one here silently misprices every high-mileage claim.
    expect(tieredMileagePence(10_000)).toBe(10_000 * 45);
    expect(tieredMileagePence(10_001)).toBe(10_000 * 45 + 25);
  });

  it("rejects a negative or non-finite distance rather than claiming it", () => {
    expect(tieredMileagePence(-1)).toBeNull();
    expect(tieredMileagePence(Number.NaN)).toBeNull();
  });
});

describe("the sign-off gate", () => {
  it("never lets an amount out while the rates are unsigned", () => {
    // ONE UNCONDITIONAL assertion, following the form and the reasoning in
    // config/expense-categories.test.ts: `if (FLAG) { expect(...) }` asserts
    // nothing while the flag is false, so it reports green for its whole useful
    // life and only starts working on the commit that needs it already
    // trustworthy. This form always evaluates.
    const leakedWhileUnsigned =
      !MILEAGE_RATES_SIGNED_OFF && mileageClaimPence(5_000) !== null;
    expect(leakedWhileUnsigned).toBe(false);
  });

  it("has tiers present so signing off is a one-line flip, not a data entry job", () => {
    expect(MILEAGE_RATE_TIERS.length).toBeGreaterThan(0);
  });

  it("covers mileage from the first mile with no gap at the bottom", () => {
    // A gap would silently drop the first N miles of every claim.
    expect(MILEAGE_RATE_TIERS[0]?.throughMiles).toBe(10_000);
  });
});
