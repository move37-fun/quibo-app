import { expect, it } from "vitest";
import { isTaxYearOption } from "@/config/tax-rates";
import { isAiTestTaxYear } from "./tax-year";

it("admits current-year documents only to isolated tests, not production capture", () => {
  expect(isAiTestTaxYear("2026/27")).toBe(true);
  expect(isTaxYearOption("2026/27")).toBe(false);
});
it.each([null, 2026, "2026/28", "2027/28", "26/27", "2026/27 "])(
  "rejects unsupported test year %s",
  (value) => {
    expect(isAiTestTaxYear(value)).toBe(false);
  },
);
