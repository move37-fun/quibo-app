import { describe, expect, it } from "vitest";
import {
  allowanceTreatment,
  capitalAllowancePence,
  capitalAllowanceRateFor,
  capitalAllowanceRatesSignedOff,
  co2Band,
  financeTypeAllowsAllowance,
  resolveFinanceType,
} from "./capital-allowances";

describe("co2Band — the boundaries are where a mix-up costs 3x", () => {
  it("bands 0 g/km as zero-emission", () => {
    expect(co2Band(0)).toBe("zero_emission");
  });

  it("bands 1 and 50 g/km as low-emission (main rate)", () => {
    expect(co2Band(1)).toBe("low_emission");
    expect(co2Band(50)).toBe("low_emission");
  });

  it("bands 51 g/km as high-emission (special rate)", () => {
    expect(co2Band(51)).toBe("high_emission");
  });

  it("refuses an unusable figure rather than banding it", () => {
    expect(co2Band(-1)).toBeNull();
    expect(co2Band(Number.NaN)).toBeNull();
  });
});

describe("allowanceTreatment — the band ALONE no longer decides the rate", () => {
  // Aaron, 2026-08-18. Two boundaries cost real money here: 50 vs 51 g/km is 3x
  // the allowance, and new vs used on a zero-emission car is 5.5x (100% vs 18%).
  it.each([
    [0, true, "first_year_zero_emission"],
    [0, false, "main_pool"],
    [1, true, "main_pool"],
    [1, false, "main_pool"],
    [50, true, "main_pool"],
    [50, false, "main_pool"],
    [51, true, "special_rate"],
    [51, false, "special_rate"],
    [200, true, "special_rate"],
    [200, false, "special_rate"],
  ])("%i g/km, new and unused = %s -> %s", (co2, newAndUnused, expected) => {
    expect(allowanceTreatment(co2, newAndUnused)).toBe(expected);
  });

  it("only a ZERO-emission car can reach the first-year 100%", () => {
    // New-and-unused is necessary but NOT sufficient. A brand-new 45 g/km hybrid
    // is main pool — reading newAndUnused without the band would hand it the
    // largest deduction this product produces, and it would reconcile.
    expect(allowanceTreatment(45, true)).toBe("main_pool");
    expect(allowanceTreatment(1, true)).toBe("main_pool");
  });

  it("puts a second-hand electric car in the MAIN POOL, not on 100%", () => {
    // "A second-hand electric car goes into the main pool at 18% for this 2025/26
    // return." Same pool as a 1–50 g/km car, so the same rate — one figure, two
    // routes in, rather than a duplicated 0.18.
    expect(allowanceTreatment(0, false)).toBe("main_pool");
    expect(capitalAllowanceRateFor("main_pool", "2025/26")).toBe(0.18);
  });

  it("refuses an unusable CO2 figure rather than picking a treatment", () => {
    for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(allowanceTreatment(bad, true)).toBeNull();
      expect(allowanceTreatment(bad, false)).toBeNull();
    }
  });
});

describe("capitalAllowanceRateFor — Aaron's rates, 2026-08-10", () => {
  it("gives 100% for a new and unused fully electric car", () => {
    expect(capitalAllowanceRateFor("first_year_zero_emission", "2025/26")).toBe(
      1,
    );
  });

  it("gives the 18% main rate for the main pool in 2025/26", () => {
    expect(capitalAllowanceRateFor("main_pool", "2025/26")).toBe(0.18);
  });

  it("gives the 6% special rate above 50 g/km", () => {
    expect(capitalAllowanceRateFor("special_rate", "2025/26")).toBe(0.06);
  });

  // THE WHOLE POINT OF THE YEAR KEY. gov.uk now shows 14% as the main rate
  // because it changed on 6 April 2026, while a 2025/26 return needs 18%.
  it("holds NO figures for 2026/27, so 14% can never be applied by accident", () => {
    expect(capitalAllowanceRateFor("main_pool", "2026/27")).toBeNull();
  });

  it("accepts the dashed form-year notation as well as the slashed one", () => {
    expect(capitalAllowanceRateFor("main_pool", "2025-26")).toBe(0.18);
  });
});

describe("capitalAllowancePence — the gated door", () => {
  it("restricts the allowance by private use", () => {
    // £20,000 car, 6% special rate = £1,200; 25% private use leaves £900.
    expect(capitalAllowancePence(2_000_000, 120, 25, "2025/26", true)).toBe(
      90_000,
    );
  });

  it("claims the whole 100% FYA on a NEW electric car with no private use", () => {
    expect(capitalAllowancePence(3_000_000, 0, 0, "2025/26", true)).toBe(
      3_000_000,
    );
  });

  it("prices a SECOND-HAND electric car at 18%, which is Aaron's worked answer", () => {
    // His example, 2026-08-18: "So your £30,000 example would be: £30,000 x 18% =
    // £5,400." Before the new-and-unused question existed this returned £30,000 —
    // a £24,600 over-claim on a return the subbie signs.
    expect(capitalAllowancePence(3_000_000, 0, 0, "2025/26", false)).toBe(
      540_000,
    );
  });

  it("keeps his signed-off 120 g/km worked example at £1,200", () => {
    // The figure he confirmed in box 25 on 2026-08-18. New-and-unused must not
    // move it: a 120 g/km car is special rate either way.
    expect(capitalAllowancePence(2_000_000, 120, 0, "2025/26", true)).toBe(
      120_000,
    );
    expect(capitalAllowancePence(2_000_000, 120, 0, "2025/26", false)).toBe(
      120_000,
    );
  });

  it("returns 0 for wholly private use — a real nil, not a withholding", () => {
    expect(capitalAllowancePence(2_000_000, 120, 100, "2025/26", true)).toBe(0);
  });

  it("WITHHOLDS for a year we hold no signed-off rates for", () => {
    expect(
      capitalAllowancePence(2_000_000, 120, 0, "2024/25", true),
    ).toBeNull();
  });

  it("withholds on an unusable CO2 figure rather than guessing a band", () => {
    expect(capitalAllowancePence(2_000_000, -1, 0, "2025/26", true)).toBeNull();
  });

  it("withholds on an out-of-range private-use share", () => {
    expect(
      capitalAllowancePence(2_000_000, 120, 101, "2025/26", true),
    ).toBeNull();
  });
});

describe("resolveFinanceType — sorting a PCP into a bucket Aaron already ruled on", () => {
  // His category (b), 2026-08-18: "hire purchase / finance agreement under which
  // they will or may become the owner". An optional final payment IS "may become
  // the owner", so a PCP with one is that bucket and not a third treatment.
  it("treats a PCP with a route to ownership as hire purchase", () => {
    expect(resolveFinanceType("pcp", "yes")).toBe("hire_purchase");
  });

  // His category (d). No allowance on the car's value; the business share of the
  // payments is relieved as ordinary motor spend through categorisation instead.
  it("treats a PCP with no route to ownership as a lease", () => {
    expect(resolveFinanceType("pcp", "no")).toBe("lease");
  });

  it("resolves a 'not sure' the same way, because the answer is about the paperwork", () => {
    // "Not sure" is the customer failing to NAME their agreement, which says nothing
    // about what is in it. The owner-option question asks about substance, so it
    // resolves both held types identically.
    expect(resolveFinanceType("not_sure", "yes")).toBe("hire_purchase");
    expect(resolveFinanceType("not_sure", "no")).toBe("lease");
  });

  it("KEEPS the car held when they cannot tell, and when nothing was answered", () => {
    // The only safe default. Guessing either way moves the largest deduction this
    // product can produce, and both guesses print a figure that reconciles.
    for (const held of ["pcp", "not_sure"] as const) {
      expect(resolveFinanceType(held, "unsure")).toBe(held);
      expect(resolveFinanceType(held, null)).toBe(held);
      expect(
        financeTypeAllowsAllowance(resolveFinanceType(held, "unsure")),
      ).toBe("review");
      expect(financeTypeAllowsAllowance(resolveFinanceType(held, null))).toBe(
        "review",
      );
    }
  });

  it("REFUSES to re-route a type that was never held", () => {
    // The question is only asked of PCP and "not sure". A stray answer arriving for
    // an outright purchase, a declared HP or a declared lease must not change it —
    // otherwise a client could turn a lease into an allowance by posting one extra
    // answer, which is the exact shape of bypass the wire allow-list exists to stop.
    for (const decided of ["outright", "hire_purchase", "lease"] as const) {
      for (const option of ["yes", "no", "unsure", null] as const) {
        expect(resolveFinanceType(decided, option)).toBe(decided);
      }
    }
  });

  it("leaves no held type able to reach a rate without being resolved first", () => {
    // The invariant behind the ordering in lib/recompute/capital-allowance.ts: an
    // unresolved held type must still come back as "review", so forgetting to call
    // the resolver withholds rather than silently claiming.
    expect(financeTypeAllowsAllowance("pcp")).toBe("review");
    expect(financeTypeAllowsAllowance("not_sure")).toBe("review");
  });
});

describe("the sign-off is per year, never global", () => {
  it("has 2025/26 signed off and nothing else", () => {
    expect(capitalAllowanceRatesSignedOff("2025/26")).toBe(true);
    expect(capitalAllowanceRatesSignedOff("2026/27")).toBe(false);
    expect(capitalAllowanceRatesSignedOff("2024/25")).toBe(false);
  });
});
