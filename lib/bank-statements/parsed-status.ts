/**
 * Bank-specific parse-status helpers. The per-file summariser itself now lives in
 * lib/statement-parse/file-status.ts, shared with the CIS side — see that module's doc
 * for the full rationale (re-derivation, the two-map dedup, the `no_file` index guard).
 * `assessBatchForGrouping` below stays bank-specific: it reads balances and periods,
 * which have no CIS meaning.
 */

import type { ParsedStatementRecord } from "@/lib/bank-statements/parsed-store";
import {
  reconcileBankBatch,
  reconcileBankStatement,
} from "@/lib/statement-parse/bank-statement";
import {
  type FileParseStatus as GenericFileParseStatus,
  summariseFiles,
} from "@/lib/statement-parse/file-status";
import type {
  ParsedBankStatement,
  Reconciled,
} from "@/lib/statement-parse/types";

/**
 * One bank file's state. An alias of the generic form — the shared summariser now lives in
 * lib/statement-parse/file-status.ts so the CIS side can use the same rules rather than a
 * second copy of them.
 */
export type FileParseStatus = GenericFileParseStatus<ParsedBankStatement>;

/** Summarise every file in a batch, index-aligned with `filePaths`. */
export function summariseParsedFiles(
  filePaths: readonly (string | null)[],
  rows: readonly ParsedStatementRecord[],
): FileParseStatus[] {
  return summariseFiles(filePaths, rows, reconcileBankStatement);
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
