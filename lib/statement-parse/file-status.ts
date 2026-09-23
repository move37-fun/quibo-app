/**
 * The single definition of "what state is this file in", derived from append-only parsed
 * rows — generic over the statement type so the bank and CIS sides share one copy.
 *
 * Pure: no database, no network. What a second copy would drift about is whether to
 * re-send a customer's financial document to a third-party processor, so there is one.
 *
 * ⚠️ Reconciliation is RE-DERIVED, never read off a stored `outcome` column. Only a
 * `reconcile*` function can mint a `Reconciled<T>`, and that brand cannot survive a round
 * trip through jsonb — a stored outcome is a snapshot from whenever the row was written,
 * not a live guarantee. The gate's logic may have changed since, or the row may be wrong.
 */

import type { Reconciled, ReconOutcome } from "@/lib/statement-parse/types";

/** The parsed-row fields this summariser needs. Both parsed-store record types satisfy it. */
export interface ParsedFileRecord<T> {
  filePath: string;
  reconCode: string | null;
  detail: string | null;
  parsed: T | null;
  parsedAt: string;
  held?: boolean;
}

/** One file's state. `no_file` is a stored entry that carries no path. */
export type FileParseStatus<T> =
  | { kind: "no_file" }
  | { kind: "unparsed" }
  | { kind: "reconciled"; statement: Reconciled<T> }
  | { kind: "held" }
  | { kind: "failed"; reconCode: string | null; detail: string | null };

/**
 * Summarise every file, index-aligned with `filePaths`.
 *
 * `filePaths` accepts null entries because a stored file entry's path is optional. Such a
 * file can never be signed or transmitted, so it gets its own `no_file` kind rather than
 * being dropped — dropping it would shift every later index and pair a file's index with
 * a different file's path, which in a parse route means transmitting the WRONG document
 * under the right path.
 */
export function summarizeFiles<T>(
  filePaths: readonly (string | null)[],
  rows: readonly ParsedFileRecord<T>[],
  reconcile: (statement: T) => ReconOutcome<T, string>,
): FileParseStatus<T>[] {
  // Self-sufficient rather than trusting the caller's ORDER BY: parsedAt is on the record
  // for exactly this decision. ISO-8601 UTC from timestamptz, so lexicographic ordering
  // is chronological. A sort living in a sibling file is not a guarantee this function can
  // rely on — if it were ever flipped, an OLDER transcription would win for every file.
  //
  // The two maps are deliberately separate: `latestRow` answers "was this attempted at
  // all", while `latestParsed` answers "what is the newest actual transcription". A single
  // map would let a later parsed-null failure erase an earlier good attempt, and the file
  // would then count as neither reconciled nor unparsed — silently vanishing.
  const latestRow = new Map<string, ParsedFileRecord<T>>();
  const latestParsed = new Map<string, T>();
  for (const row of [...rows].sort((a, b) =>
    a.parsedAt.localeCompare(b.parsedAt),
  )) {
    latestRow.set(row.filePath, row);
    if (row.parsed) latestParsed.set(row.filePath, row.parsed);
  }

  return filePaths.map((path) => {
    if (!path) return { kind: "no_file" };

    const row = latestRow.get(path);
    if (row?.held) return { kind: "held" };

    const parsed = latestParsed.get(path);
    if (parsed) {
      const outcome = reconcile(parsed);
      if (outcome.status === "reconciled") {
        return { kind: "reconciled", statement: outcome.statement };
      }
      // Prefer the LIVE issue over the stored code, for the same reason the status is
      // re-derived at all: the stored one describes an older run of the gate.
      const first = outcome.issues[0];
      return {
        kind: "failed",
        reconCode: first?.code ?? null,
        detail: first?.detail ?? null,
      };
    }

    if (!row) return { kind: "unparsed" };
    // Attempted, but nothing ever transcribed (transport failure, unreadable file,
    // invalid response). The stored row is the only record of what went wrong.
    return { kind: "failed", reconCode: row.reconCode, detail: row.detail };
  });
}
