import { describe, expect, it } from "vitest";
import {
  asWorkUsePercent,
  privateUsePercentFromWorkUse,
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
