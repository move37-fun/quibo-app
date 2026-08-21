import { describe, expect, it } from "vitest";
import {
  SECOND_CHECK_SIGNED_OFF,
  SECOND_CHECK_THRESHOLDS,
} from "./second-check";

describe("second-check sign-off", () => {
  it("is OPEN, on Aaron's figures of 2026-08-18", () => {
    // He set them: "a) Total expenses — 30% of turnover… c) Any single
    // payment/expense — £5,000. d) If one fires — yes, ask them to double-check
    // and confirm it."
    expect(SECOND_CHECK_SIGNED_OFF).toBe(true);
  });

  it("carries HIS numbers, not the placeholders he was offered", () => {
    // 30%, not the 60% put to him — he halved it, so this is materially stricter
    // than the placeholder and will flag far more cases.
    expect(SECOND_CHECK_THRESHOLDS.maxExpenseRatio).toBe(0.3);
    expect(SECOND_CHECK_THRESHOLDS.maxSingleClaimPence).toBe(500_000);
  });

  it("has NO per-category threshold, because he declined that rule", () => {
    // "Any single expense category — Don't need this one." Deleted from the type
    // rather than sentinelled, so putting it back is a visible type change.
    expect(SECOND_CHECK_THRESHOLDS).not.toHaveProperty(
      "maxSingleCategoryRatio",
    );
  });

  it("asks about ANY materials shortfall, which is the answer he actually gave", () => {
    // Aaron, 2026-08-21: "Let's say anything below what's on the CIS statement is
    // just a warning, and they can either accept it and move on or correct it." He
    // was asked for a percentage and declined to name one, so the tolerance is zero.
    //
    // 1.0 is the encoding of "any shortfall", NOT a placeholder: the comparison in
    // lib/recompute/second-check.ts is `claimed / declared < tolerance`, so 1.0
    // fires a penny short and stays quiet on an exact match. A value BELOW 1 here
    // would silently forgive a shortfall he asked us to raise.
    expect(SECOND_CHECK_THRESHOLDS.minMaterialsClaimedRatio).toBe(1.0);
  });

  it("holds ratios as fractions, not percentages", () => {
    // A 30 here instead of 0.3 would make every ratio check unreachable, and
    // silently — no flag would ever fire and nothing would look wrong.
    expect(SECOND_CHECK_THRESHOLDS.maxExpenseRatio).toBeGreaterThan(0);
    expect(SECOND_CHECK_THRESHOLDS.maxExpenseRatio).toBeLessThanOrEqual(1);
  });

  it("holds the single-claim ceiling in PENCE", () => {
    // Pounds here would fire on every £5,000 claim — a threshold off by 100x
    // still looks like a plausible number, which is why this is asserted.
    expect(SECOND_CHECK_THRESHOLDS.maxSingleClaimPence).toBeGreaterThanOrEqual(
      100_000,
    );
  });
});
