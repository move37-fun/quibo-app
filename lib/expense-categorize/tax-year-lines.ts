import {
  dateInTaxYear,
  taxYearBounds,
} from "@/lib/statement-parse/tax-year-scope";
import type { CandidateLine } from "./types";

/** Scope already-reconciled spend before grouping; null means unsafe evidence. */
export function linesInTaxYear(
  lines: readonly CandidateLine[],
  taxYear: string,
): readonly CandidateLine[] | null {
  const included: CandidateLine[] = [];
  // Validate the year even when there are no spend lines.
  if (!taxYearBounds(taxYear)) return null;
  for (const line of lines) {
    const inYear = dateInTaxYear(line.date, taxYear);
    if (inYear === null) return null;
    if (inYear) included.push(line);
  }
  return included;
}
