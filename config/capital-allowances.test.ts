import { describe, expect, it } from "vitest";
import {
  capitalAllowancePence,
  capitalAllowanceRateFor,
  capitalAllowanceRatesSignedOff,
  co2Band,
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

describe("capitalAllowanceRateFor — Aaron's rates, 2026-08-10", () => {
  it("gives 100% for a fully electric car", () => {
    expect(capitalAllowanceRateFor("zero_emission", "2025/26")).toBe(1);
  });

  it("gives the 18% main rate for 1-50 g/km in 2025/26", () => {
    expect(capitalAllowanceRateFor("low_emission", "2025/26")).toBe(0.18);
  });

  it("gives the 6% special rate above 50 g/km", () => {
    expect(capitalAllowanceRateFor("high_emission", "2025/26")).toBe(0.06);
  });

  // THE WHOLE POINT OF THE YEAR KEY. gov.uk now shows 14% as the main rate
  // because it changed on 6 April 2026, while a 2025/26 return needs 18%.
  it("holds NO figures for 2026/27, so 14% can never be applied by accident", () => {
    expect(capitalAllowanceRateFor("low_emission", "2026/27")).toBeNull();
  });

  it("accepts the dashed form-year notation as well as the slashed one", () => {
    expect(capitalAllowanceRateFor("low_emission", "2025-26")).toBe(0.18);
  });
});

describe("capitalAllowancePence — the gated door", () => {
  it("restricts the allowance by private use", () => {
    // £20,000 car, 6% special rate = £1,200; 25% private use leaves £900.
    expect(capitalAllowancePence(2_000_000, 120, 25, "2025/26")).toBe(90_000);
  });

  it("claims the whole 100% FYA on an electric car with no private use", () => {
    expect(capitalAllowancePence(3_000_000, 0, 0, "2025/26")).toBe(3_000_000);
  });

  it("returns 0 for wholly private use — a real nil, not a withholding", () => {
    expect(capitalAllowancePence(2_000_000, 120, 100, "2025/26")).toBe(0);
  });

  it("WITHHOLDS for a year we hold no signed-off rates for", () => {
    expect(capitalAllowancePence(2_000_000, 120, 0, "2024/25")).toBeNull();
  });

  it("withholds on an unusable CO2 figure rather than guessing a band", () => {
    expect(capitalAllowancePence(2_000_000, -1, 0, "2025/26")).toBeNull();
  });

  it("withholds on an out-of-range private-use share", () => {
    expect(capitalAllowancePence(2_000_000, 120, 101, "2025/26")).toBeNull();
  });
});

describe("the sign-off is per year, never global", () => {
  it("has 2025/26 signed off and nothing else", () => {
    expect(capitalAllowanceRatesSignedOff("2025/26")).toBe(true);
    expect(capitalAllowanceRatesSignedOff("2026/27")).toBe(false);
    expect(capitalAllowanceRatesSignedOff("2024/25")).toBe(false);
  });
});
