/**
 * Validation for the CSV-export audit payload.
 *
 * Pure and I/O-free, split from the route for the same reason lib/admin/audit-fields.ts
 * is split from lib/admin/audit.ts: this is the part with actual logic, and it is the
 * part worth testing without mocks.
 *
 * It matters more than a typical body check. The export is client-side (the rows are
 * already in the browser), so this endpoint's entire input is self-reported by the
 * caller, and whatever survives lands in a `jsonb` column that is append-only by
 * trigger — a bad row can never be cleaned up. So the rule here is allow-list, not
 * sanitise: the table must be a real view, and column keys must belong to that view.
 * Anything else is dropped or rejects the whole request.
 */

import { TABLE_VIEWS } from "@/lib/admin/tables";

export interface ExportLogRequest {
  /** A key of TABLE_VIEWS — becomes the audit row's subject_id. */
  table: string;
  /** Rows written to the file, as reported by the browser. See the caveat below. */
  rowCount: number;
  /** Visible column keys, already narrowed to ones the view really has. */
  columns: string[];
  /** Whether a search filter was active — NOT what was searched for. */
  filtered: boolean;
}

/**
 * Parse an untrusted export-log body, or null if it can't be trusted.
 *
 * CAVEAT, stated where the data enters: `rowCount` is whatever the browser said. Nothing
 * server-side can verify it, because nothing server-side produced the file. This is a
 * good-faith record of a staff action on an authenticated surface, not an enforcement
 * boundary — treat the count as indicative. Making it authoritative would mean moving
 * the export server-side and re-deriving the admin's filter and sort there.
 *
 * The search TERM is deliberately not part of this payload. An admin searching
 * "bob@example.com" before exporting would otherwise copy a customer's email into the
 * audit metadata — precisely what the AuditEntry.metadata PII rule forbids. Only the
 * boolean "was a filter active" is recorded.
 */
export function parseExportLogRequest(body: unknown): ExportLogRequest | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return null;
  }
  const input = body as Record<string, unknown>;

  // Allow-list the table: an unknown string here would become the subject_id of a
  // permanent row and quietly widen the trail's vocabulary.
  const table = input.table;
  if (typeof table !== "string" || !(table in TABLE_VIEWS)) return null;

  const rowCount = input.rowCount;
  if (
    typeof rowCount !== "number" ||
    !Number.isSafeInteger(rowCount) ||
    rowCount < 0
  ) {
    return null;
  }

  const filtered = input.filtered;
  if (typeof filtered !== "boolean") return null;

  if (!Array.isArray(input.columns)) return null;
  // Narrow to the view's own keys. This both keeps client strings out of the metadata
  // and bounds the array length by construction — no explicit cap needed.
  const known = new Set(TABLE_VIEWS[table].columns.map((c) => c.key));
  const columns = input.columns.filter(
    (c): c is string => typeof c === "string" && known.has(c),
  );

  return { table, rowCount, columns, filtered };
}
