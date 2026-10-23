import { isIsoDate } from "./protocol";

/** Inclusive UK income-tax-year dates, derived from a server-owned case year. */
export function taxYearBounds(
  taxYear: string,
): { start: string; end: string } | null {
  const match = /^(\d{4})\/(\d{2})$/.exec(taxYear);
  if (!match) return null;
  const startYear = Number(match[1]);
  if (
    startYear < 2000 ||
    startYear > 2098 ||
    Number(match[2]) !== (startYear + 1) % 100
  )
    return null;
  return {
    start: `${startYear}-04-06`,
    end: `${startYear + 1}-04-05`,
  };
}

/** Null means an invalid year or date, never an out-of-year transaction. */
export function dateInTaxYear(date: string, taxYear: string): boolean | null {
  const bounds = taxYearBounds(taxYear);
  if (!bounds || !isIsoDate(date)) return null;
  return date >= bounds.start && date <= bounds.end;
}
