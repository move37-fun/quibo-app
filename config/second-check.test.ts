import { describe, expect, it } from "vitest";
import {
  SECOND_CHECK_SIGNED_OFF,
  SECOND_CHECK_THRESHOLDS,
} from "./second-check";

describe("second-check sign-off", () => {
  it("is CLOSED until Aaron sets the thresholds", () => {
    // Design §7.2: the thresholds are his to set. Until he answers, no flag may
    // reach a customer. Flipping this to true without his reply is exactly the
    // change this assertion exists to force a conversation about.
    expect(SECOND_CHECK_SIGNED_OFF).toBe(false);
  });

  it("holds ratios as fractions, not percentages", () => {
    // A 60 here instead of 0.6 would make every ratio check unreachable, and
    // silently — no flag would ever fire and nothing would look wrong.
    expect(SECOND_CHECK_THRESHOLDS.maxExpenseRatio).toBeGreaterThan(0);
    expect(SECOND_CHECK_THRESHOLDS.maxExpenseRatio).toBeLessThanOrEqual(1);
    expect(SECOND_CHECK_THRESHOLDS.maxSingleCategoryRatio).toBeGreaterThan(0);
    expect(SECOND_CHECK_THRESHOLDS.maxSingleCategoryRatio).toBeLessThanOrEqual(
      1,
    );
  });

  it("holds the single-claim ceiling in PENCE", () => {
    // Pounds here would fire on every £5,000 claim — a threshold off by 100x
    // still looks like a plausible number, which is why this is asserted.
    expect(SECOND_CHECK_THRESHOLDS.maxSingleClaimPence).toBeGreaterThanOrEqual(
      100_000,
    );
  });
});
