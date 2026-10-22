/**
 * CSV serialisation for the admin record tables — the accountant handoff.
 *
 * Pure and DOM-free so it unit-tests directly; the browser-only download side
 * (Blob + object URL) lives in components/admin/DataTableClient.tsx.
 *
 * This deliberately does NOT reuse `plainCellText` from format-cell.tsx. That one
 * renders for a *screen*: it truncates ids to `abc12345…` and writes "—" for
 * blanks. Both are wrong in an export — a truncated UUID can't be looked up, and
 * an em dash isn't an empty cell to a spreadsheet. Dates and money also change
 * shape here (sortable ISO-ish, bare decimals) so a spreadsheet reads them as
 * dates and numbers rather than text.
 */

import { tradeLabel } from "@/config/capture-trades";
import { statusStyle } from "@/lib/admin/status";
import type { ColumnKind } from "@/lib/admin/tables";

/** The subset of a ViewColumn the serialiser needs. */
export interface CsvColumn {
  key: string;
  label: string;
  kind?: ColumnKind;
}

// Pinned to London for the same reason format-cell.tsx pins it: a UK product's
// export should read in UK time regardless of where the admin's laptop is.
const londonParts = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** `YYYY-MM-DD[ HH:mm]` in London time — sortable as plain text, unlike "27 Jul". */
function londonTimestamp(value: unknown, withTime: boolean): string {
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) return String(value);
  const p: Record<string, string> = {};
  for (const part of londonParts.formatToParts(parsed))
    p[part.type] = part.value;
  const date = `${p.year}-${p.month}-${p.day}`;
  return withTime ? `${date} ${p.hour}:${p.minute}` : date;
}

/** Serialise one cell to its CSV text (unquoted, unescaped). */
export function csvCell(kind: ColumnKind | undefined, value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  switch (kind) {
    case "trade":
      return tradeLabel(String(value));
    case "contact-attachments":
      // Export filenames only, never private Storage paths or temporary credentials.
      return Array.isArray(value)
        ? value.map((file) => file.name).join("; ")
        : "";
    // Semicolons, not commas: this string goes into a CSV cell, and joining an
    // array with the delimiter would split one column into several for anyone
    // whose reader is even slightly lenient about quoting.
    case "list":
      return Array.isArray(value) ? value.join("; ") : String(value);
    case "date":
      return londonTimestamp(value, false);
    case "datetime":
      return londonTimestamp(value, true);
    case "bool":
      return value ? "Yes" : "No";
    case "status":
      return statusStyle(value).label;
    case "money-pence": {
      // Bare decimal, no "£": a currency symbol makes Excel treat the column as text.
      const pence = Number(value);
      return Number.isFinite(pence) ? (pence / 100).toFixed(2) : String(value);
    }
    default:
      // Includes id / token / lead-ref — kept whole, unlike the on-screen shortId.
      return String(value);
  }
}

/**
 * True when a spreadsheet would evaluate this text as a formula on open. A lead
 * controls their own name, so `=HYPERLINK("http://evil","click")` is a real
 * injection path into whoever opens the export (OWASP: CSV injection).
 * A leading "-" only counts when the value isn't a number, so -5.00 stays numeric.
 */
function isFormulaLike(text: string): boolean {
  if (!/^[=+@\t\r]/.test(text)) {
    return text.startsWith("-") && !Number.isFinite(Number(text));
  }
  return true;
}

/** Quote/escape one field per RFC 4180, guarding formula-like values first. */
function escapeField(text: string): string {
  const guarded = isFormulaLike(text) ? `'${text}` : text;
  return /[",\r\n]/.test(guarded)
    ? `"${guarded.replace(/"/g, '""')}"`
    : guarded;
}

/**
 * Render columns + rows as an RFC 4180 CSV string (CRLF-separated, no trailing
 * newline, no BOM — the caller adds the BOM when building the Blob so Excel
 * reads it as UTF-8).
 */
export function toCsv(
  columns: CsvColumn[],
  rows: Record<string, unknown>[],
): string {
  const header = columns.map((c) => escapeField(c.label)).join(",");
  const body = rows.map((row) =>
    columns.map((c) => escapeField(csvCell(c.kind, row[c.key]))).join(","),
  );
  return [header, ...body].join("\r\n");
}

/** `quibo-leads-2026-07-27.csv` — table + export date, so downloads don't collide. */
export function csvFilename(table: string, now: Date): string {
  return `quibo-${table}-${londonTimestamp(now, false)}.csv`;
}
