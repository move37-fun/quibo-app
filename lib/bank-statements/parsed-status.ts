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
import {
  reconcileBankBatch,
  reconcileBankStatement,
} from "@/lib/statement-parse/bank-statement";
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
  // Self-sufficient rather than trusting the caller's ORDER BY: parsedAt is on the
  // record for exactly this decision (the same fix proposal-status.ts carries). ISO-8601
  // UTC from timestamptz, so lexicographic ordering is chronological.
  // getParsedStatementsForBatch already sorts oldest-first, but that sort living in a
  // sibling file is not a guarantee this function can rely on — if it were ever flipped,
  // an OLDER transcription would win for every file, and the spend figures two new
  // consumers group from it would be silently stale with no test catching it.
  //
  // The two maps are deliberately separate: `latestRow` answers "was this attempted at
  // all", while `latestParsed` answers "what is the newest actual transcription". A
  // single map would let a later parsed-null failure erase an earlier good attempt, and
  // the file would then count as neither reconciled nor unparsed — silently vanishing.
  const latestRow = new Map<string, ParsedStatementRecord>();
  const latestParsed = new Map<string, ParsedBankStatement>();
  for (const row of [...rows].sort((a, b) =>
    a.parsedAt.localeCompare(b.parsedAt),
  )) {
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

/**
 * Whether a batch may be GROUPED — i.e. whether its money-out lines can honestly
 * be treated as one continuous run of trading.
 *
 * ⚠️ "EVERY FILE RECONCILED" IS NOT SUFFICIENT, AND THAT IS THE WHOLE POINT OF
 * THIS FUNCTION. `reconcileBankBatch` exists because a subbie who uploads
 * April–June and August–March passes every individual file's balance gate while
 * silently understating a year of trading, and because the same statement
 * uploaded twice under two filenames reconciles twice over — `groupMoneyOut` has
 * no dedup, so those lines are counted twice. One is an UNDER-claim, the other an
 * OVER-claim, and neither leaves anything on screen looking wrong.
 *
 * Shared for the same reason `summariseParsedFiles` above is shared: three
 * surfaces must reach the same verdict — the admin categorise route (which
 * transmits), `loadCaseProposals` (which shows a customer the totals), and
 * `categoriseDisabledReason` (which decides whether to offer the button at all).
 * What a second copy would drift about is whether a customer's spend figures are
 * complete, so there is exactly one copy.
 *
 * `statuses` is index-aligned with the batch's own file list (that is what
 * `summariseParsedFiles` returns), so its length IS the batch's file count — a
 * zero-length batch is reported `incomplete`, never vacuously ready.
 *
 * Costs no model call and no read: it is arithmetic over statements already in
 * memory.
 */
export type BatchGroupingVerdict =
  /** Every file reconciled AND the run joins up. `statements` is period-ordered. */
  | { kind: "ready"; statements: readonly Reconciled<ParsedBankStatement>[] }
  /** At least one file is unparsed, failed or pathless — or the batch is empty. */
  | { kind: "incomplete"; reconciled: number; files: number }
  /** Every file reconciled, but the batch cannot be grouped. `reason` says why. */
  | { kind: "unchained"; reason: BatchUnchainedReason };

/**
 * Why a fully-reconciled batch still cannot be grouped.
 *
 * The distinction exists because the two send an operator to do different
 * things, and one of them used to be reported as the other. `broken` means go
 * and find the statement that is missing, duplicated or misread. `period_unreadable`
 * means the statements we hold may well be complete — we simply could not read the
 * period line off the one we have, so we cannot prove it covers the year.
 *
 * ⚠️ `period_unreadable` is deliberately limited to a batch of ONE. With two or
 * more statements an unreadable period also means an ADJACENT PAIR went unchecked,
 * which is the missing-month case again — so a mixed batch reports `broken`, the
 * more serious reading. Widening this to "every issue is missing_period" would
 * quietly downgrade that.
 */
export type BatchUnchainedReason = "broken" | "period_unreadable";

export function assessBatchForGrouping(
  statuses: readonly FileParseStatus[],
): BatchGroupingVerdict {
  const reconciled = statuses.flatMap((status) =>
    status.kind === "reconciled" ? [status.statement] : [],
  );
  if (statuses.length === 0 || reconciled.length !== statuses.length) {
    return {
      kind: "incomplete",
      reconciled: reconciled.length,
      files: statuses.length,
    };
  }

  // Only meaningful over a complete set — the chain joins each statement to the
  // next, which says nothing across a file that was never transcribed.
  const outcome = reconcileBankBatch(reconciled);
  if (outcome.status !== "reconciled") {
    // A batch of one has no join to fail: there is no neighbour to gap against,
    // overlap with, or break a balance chain to. So its only possible complaint
    // is that we could not read its period dates — a real evidence gap (nothing
    // then proves the statement covers the year the return is for), but NOT the
    // missing month that "these statements don't join up" tells an operator to
    // go and look for. The gate is unchanged; only the reason it reports is.
    const periodUnreadable =
      reconciled.length === 1 &&
      outcome.issues.every((issue) => issue.code === "missing_period");
    return {
      kind: "unchained",
      reason: periodUnreadable ? "period_unreadable" : "broken",
    };
  }
  // The batch outcome's `statements` are sorted by period start, so grouping and
  // any figure derived from it reads the run in the order it happened.
  return { kind: "ready", statements: outcome.statements };
}
