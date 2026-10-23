import { describe, expect, it } from "vitest";
import { dateInTaxYear, taxYearBounds } from "./tax-year-scope";

describe("tax-year scope", () => {
  it("includes both 2025/26 boundaries and excludes adjacent dates", () => {
    expect(taxYearBounds("2025/26")).toEqual({
      start: "2025-04-06",
      end: "2026-04-05",
    });
    expect(dateInTaxYear("2025-04-05", "2025/26")).toBe(false);
    expect(dateInTaxYear("2025-04-06", "2025/26")).toBe(true);
    expect(dateInTaxYear("2026-04-05", "2025/26")).toBe(true);
    expect(dateInTaxYear("2026-04-06", "2025/26")).toBe(false);
  });

  it("refuses invalid years and invalid calendar dates", () => {
    expect(taxYearBounds("2025/27")).toBeNull();
    expect(dateInTaxYear("2026-02-30", "2025/26")).toBeNull();
    expect(dateInTaxYear("2026-04-05", "2025/27")).toBeNull();
  });
});
