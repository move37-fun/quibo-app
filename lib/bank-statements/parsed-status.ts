/**
 * The single definition of "what state is this file in", derived from the append-only
 * `parsed_statements` rows.
 *
 * Pure: no database, no network. Three callers share it — the batch-chain route, the
 * admin lead-detail page, and the parse route's already-reconciled guard — so that they
 * agree by construction rather than by three matching comments. A second surface with
 * its own copy of these rules would drift, and the thing it would drift about is whether
 * to re-send a customer's bank statement to a third-party processor.
 *
 * ⚠️ Reconciliation is RE-DERIVED, never read off the stored `outcome` column. Only
 * `reconcileBankStatement` can mint a `Reconciled<ParsedBankStatement>`, and that brand
 * cannot survive a round trip through jsonb — a stored `outcome` is a snapshot from
 * whenever the row was written, not a live guarantee. The gate's logic may have changed
 * since, or the row may simply be wrong.
 */

import type { ParsedStatementRecord } from "@/lib/bank-statements/parsed-store";
import { reconcileBankStatement } from "@/lib/statement-parse/bank-statement";
import type {
  ParsedBankStatement,
  Reconciled,
} from "@/lib/statement-parse/types";

/** One file's state. `no_file` is a batch row whose jsonb entry carries no path. */
export type FileParseStatus =
  | { kind: "no_file" }
  | { kind: "unparsed" }
  | { kind: "reconciled"; statement: Reconciled<ParsedBankStatement> }
  | { kind: "failed"; reconCode: string | null; detail: string | null };

/**
 * Summarise every file in a batch, index-aligned with `filePaths`.
 *
 * `filePaths` accepts null entries because `BankFile.path` is optional in the stored
 * jsonb. Such a file can never be signed or transmitted, so it gets its own `no_file`
 * kind rather than being dropped — dropping it would shift every later index and pair a
 * file's index with a different file's path, which in the parse route means transmitting
 * the WRONG document under the right path.
 */
export function summariseParsedFiles(
  filePaths: readonly (string | null)[],
  rows: readonly ParsedStatementRecord[],
): FileParseStatus[] {
  // Rows arrive oldest-first (getParsedStatementsForBatch), so the last `.set()` wins.
  // The two maps are deliberately separate: `latestRow` answers "was this attempted at
  // all", while `latestParsed` answers "what is the newest actual transcription". A
  // single map would let a later parsed-null failure erase an earlier good attempt, and
  // the file would then count as neither reconciled nor unparsed — silently vanishing.
  const latestRow = new Map<string, ParsedStatementRecord>();
  const latestParsed = new Map<string, ParsedBankStatement>();
  for (const row of rows) {
    latestRow.set(row.filePath, row);
    if (row.parsed) latestParsed.set(row.filePath, row.parsed);
  }

  return filePaths.map((path) => {
    if (!path) return { kind: "no_file" };

    const parsed = latestParsed.get(path);
    if (parsed) {
      const outcome = reconcileBankStatement(parsed);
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

    const row = latestRow.get(path);
    if (!row) return { kind: "unparsed" };
    // Attempted, but nothing ever transcribed (transport failure, unreadable file,
    // invalid response). The stored row is the only record of what went wrong.
    return { kind: "failed", reconCode: row.reconCode, detail: row.detail };
  });
}
