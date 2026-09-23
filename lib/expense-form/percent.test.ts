import { describe, expect, it } from "vitest";
import {
  applyWorkUse,
  asWorkUsePercent,
  privateUsePercentFromWorkUse,
  workUseFromPence,
  workUsePercentFromPrivate,
} from "./percent";

describe("work-use / private-use conversion", () => {
  // ⚠️ THE FOUR-FOLD UNDER-CLAIM. Rich asks "What percentage was for work?" and
  // the subbie answers 80. We store PRIVATE use, and lib/live-questions/types.ts
  // warns on the vehicle_private_use answer that "inverting one of them silently
  // claims the private share". Store 80 as private and the claim becomes 20% of
  // the spend instead of 80% — a plausible figure that errors nowhere. This test
  // is the reason the conversion exists; do not "simplify" it away.
  it("turns Rich's 80% work use into the 20% private use we store", () => {
    const work = asWorkUsePercent(80);
    expect(work).not.toBeNull();
    expect(privateUsePercentFromWorkUse(work as never)).toBe(20);
  });

  it("round-trips without drift, including a fractional share", () => {
    for (const n of [0, 12.5, 70, 80, 100]) {
      const work = asWorkUsePercent(n) as never;
      const back = workUsePercentFromPrivate(
        privateUsePercentFromWorkUse(work),
      );
      expect(back).toBe(n);
    }
  });

  // Fractional is legitimate (12.5%), matching the existing `apportionment`
  // answer's validation in app/api/dashboard/answers/route.ts, which is a
  // finite-in-range check rather than an integer one.
  it("accepts a fractional percentage", () => {
    expect(asWorkUsePercent(12.5)).toBe(12.5);
  });

  it("refuses anything outside 0..100, and anything non-finite", () => {
    for (const bad of [-1, 101, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(asWorkUsePercent(bad)).toBeNull();
    }
  });
});

describe("amount <-> share conversion", () => {
  it("reads a typed amount as its share of the group total", () => {
    expect(workUseFromPence(3930_00, 7860_00)).toBe(50);
    expect(workUseFromPence(7860_00, 7860_00)).toBe(100);
    expect(workUseFromPence(0, 7860_00)).toBe(0);
  });

  // Two decimals, per `DERIVED_SHARE_DECIMALS` — £2,000 of £7,860 is
  // 25.44529…%, which is not a figure to store or show.
  it("rounds a share that does not divide evenly to two decimals", () => {
    expect(workUseFromPence(2000_00, 7860_00)).toBe(25.45);
  });

  // ⚠️ THE PROPERTY THE LINKED BOXES RELY ON. Whatever is typed, the amount
  // the card shows must be the amount the stored share will actually claim —
  // so the round trip has to land within the rounding, not merely "close".
  it("round-trips a typed amount back to what its stored share claims", () => {
    const total = 7860_00;
    for (const typed of [0, 1_00, 2000_00, 3930_00, 7859_99, 7860_00]) {
      const share = workUseFromPence(typed, total);
      expect(share).not.toBeNull();
      const claimed = applyWorkUse(total, share as never);
      // One rounding step at two decimals: half of 0.01% of the total, plus
      // the whole-penny rounding `afterPrivateUse` itself does.
      expect(Math.abs(claimed - typed)).toBeLessThanOrEqual(total / 20000 + 1);
    }
  });

  // A card whose group total is zero has no share to express an amount as.
  // Returning 0 would read as "none of it was for work", which is a claim the
  // subbie never made.
  it("refuses a zero or negative total rather than coercing a share", () => {
    expect(workUseFromPence(0, 0)).toBeNull();
    expect(workUseFromPence(100, 0)).toBeNull();
    expect(workUseFromPence(100, -1)).toBeNull();
  });

  it("refuses a part outside the group total, and anything non-finite", () => {
    expect(workUseFromPence(7860_01, 7860_00)).toBeNull();
    expect(workUseFromPence(-1, 7860_00)).toBeNull();
    expect(workUseFromPence(Number.NaN, 7860_00)).toBeNull();
    expect(workUseFromPence(100, Number.POSITIVE_INFINITY)).toBeNull();
  });
});
