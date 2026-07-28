/**
 * Minimal RFC 4180 CSV reader — the counterpart to lib/admin/csv.ts, which *writes* CSV
 * for the admin table exports. Pure and dependency-free so it can be unit-tested.
 *
 * This exists rather than a naive `split(",")` because the real inputs need it: the Meta
 * lead-ads export carries free-text columns (WhatsApp reply bodies) containing commas,
 * escaped quotes AND embedded newlines, so a line-oriented split silently shears rows in
 * half and shifts every column after the offending field.
 *
 * Supported: quoted fields, `""` as an escaped quote inside a quoted field, embedded
 * newlines, CRLF or LF line endings, and a leading UTF-8 BOM. Not supported (because no
 * input needs it): alternative delimiters, comment lines, or a header-less `Record` read.
 */

/** Parse CSV text into rows of raw string cells. */
export function parseCsv(text: string): string[][] {
  // Strip a UTF-8 BOM: Sheets exports one, and it would otherwise become part of the
  // first header name ("﻿id" never matches "id").
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let fieldStarted = false;

  const endField = () => {
    row.push(field);
    field = "";
    fieldStarted = false;
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };

  for (let i = 0; i < input.length; i++) {
    const char = input[i];

    if (quoted) {
      if (char === '"') {
        // A doubled quote is a literal quote; a lone one closes the field.
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"' && !fieldStarted) {
      quoted = true;
      fieldStarted = true;
      continue;
    }
    if (char === ",") {
      endField();
      continue;
    }
    if (char === "\r") {
      // Consume CRLF as one terminator; a bare CR also ends the row.
      if (input[i + 1] === "\n") i++;
      endRow();
      continue;
    }
    if (char === "\n") {
      endRow();
      continue;
    }

    field += char;
    fieldStarted = true;
  }

  // Flush a final row unless the file ended on a clean line break (which would otherwise
  // yield a phantom row of one empty cell).
  if (field.length > 0 || row.length > 0) endRow();

  return rows;
}

/**
 * Parse CSV text into one object per data row, keyed by the header row.
 *
 * Short rows are padded with empty strings rather than rejected: exports routinely omit
 * trailing empty columns, and a caller that needs a value present should say so itself
 * (the cohort mapper does).
 */
export function parseCsvRecords(text: string): Record<string, string>[] {
  const rows = parseCsv(text);
  if (rows.length === 0) return [];

  const header = rows[0];
  return rows.slice(1).map((cells) => {
    const record: Record<string, string> = {};
    header.forEach((name, index) => {
      record[name] = cells[index] ?? "";
    });
    return record;
  });
}
