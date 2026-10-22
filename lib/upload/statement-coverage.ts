export interface CoveragePeriod {
  state:
    | "waiting"
    | "reading"
    | "needs_review"
    | "read"
    | "unreadable"
    | "missing"
    | "held";
  periodStart?: string | null;
  periodEnd?: string | null;
}

const DAY_MS = 86_400_000;
const MONTH_NAMES = [
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
  "January",
  "February",
  "March",
] as const;

export interface StatementCoverageMonth {
  label: (typeof MONTH_NAMES)[number];
  shortLabel: string;
  covered: boolean;
}

export interface StatementCoverage {
  months: readonly StatementCoverageMonth[];
  coveredCopy: string;
  missingCopy: string;
}

type DateRange = { start: number; end: number };

function utcDate(value: string | null | undefined): number | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const timestamp = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(timestamp)) return null;
  return new Date(timestamp).toISOString().slice(0, 10) === value
    ? timestamp
    : null;
}

function taxYearStart(taxYear: string): number | null {
  const match = /^(\d{4})\/(\d{2})$/.exec(taxYear);
  if (!match) return null;
  const startYear = Number(match[1]);
  if ((startYear + 1) % 100 !== Number(match[2])) return null;
  return Date.UTC(startYear, 3, 6);
}

function mergeRanges(ranges: readonly DateRange[]): readonly DateRange[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  const merged: DateRange[] = [];
  for (const range of sorted) {
    const previous = merged.at(-1);
    if (previous && range.start <= previous.end + DAY_MS) {
      previous.end = Math.max(previous.end, range.end);
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}

function describeMonths(
  months: readonly (typeof MONTH_NAMES)[number][],
): string {
  if (months.length === 0) return "None";
  if (months.length === 1) return months[0] ?? "None";

  const indices = months.map((month) => MONTH_NAMES.indexOf(month));
  const runs: string[] = [];
  let runStart = 0;
  for (let i = 1; i <= indices.length; i += 1) {
    if (i < indices.length && indices[i] === (indices[i - 1] ?? 0) + 1) {
      continue;
    }
    const first = months[runStart];
    const last = months[i - 1];
    runs.push(runStart === i - 1 ? String(first) : `${first} to ${last}`);
    runStart = i;
  }
  if (runs.length === 1) return runs[0] ?? "None";
  return `${runs.slice(0, -1).join(", ")} and ${runs.at(-1)}`;
}

/** Fiscal-month coverage proved by parsed statement dates, never filenames. */
export function statementCoverage<T extends CoveragePeriod>(
  files: readonly T[],
  taxYear: string,
): StatementCoverage | null {
  const start = taxYearStart(taxYear);
  if (start === null) return null;

  const ranges = files.flatMap((file): DateRange[] => {
    if (file.state !== "read") return [];
    const rangeStart = utcDate(file.periodStart);
    const rangeEnd = utcDate(file.periodEnd);
    if (rangeStart === null || rangeEnd === null || rangeEnd < rangeStart) {
      return [];
    }
    return [{ start: rangeStart, end: rangeEnd }];
  });
  if (ranges.length === 0) return null;

  const merged = mergeRanges(ranges);
  const startYear = new Date(start).getUTCFullYear();
  const months = MONTH_NAMES.map((label, index): StatementCoverageMonth => {
    const calendarMonth = 3 + index;
    const bucketStart = Date.UTC(startYear, calendarMonth, 6);
    const bucketEnd = Date.UTC(startYear, calendarMonth + 1, 5);
    return {
      label,
      shortLabel: label.slice(0, 3),
      covered: merged.some(
        (range) => range.start <= bucketStart && range.end >= bucketEnd,
      ),
    };
  });
  const covered = months.filter((month) => month.covered).map((m) => m.label);
  const missing = months.filter((month) => !month.covered).map((m) => m.label);

  return {
    months,
    coveredCopy: `${describeMonths(covered)} covered.`,
    missingCopy:
      missing.length === 0
        ? "You have the full tax year covered."
        : `${describeMonths(missing)} missing.`,
  };
}
