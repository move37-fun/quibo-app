import { isTaxYearOption } from "@/config/tax-rates";

/** Test-only document coverage, independent of production filing/rate eligibility. */
export function isAiTestTaxYear(value: unknown): value is string {
  return (
    typeof value === "string" && (value === "2026/27" || isTaxYearOption(value))
  );
}
