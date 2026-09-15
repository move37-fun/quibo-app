/**
 * Bank- and card-statement parse-status helpers. The per-file summariser itself
 * lives in lib/statement-parse/file-status.ts, shared with the CIS side — see that
 * module's doc for the full rationale (re-derivation, the two-map dedup, the
 * `no_file` index guard). `assessBatchForGrouping` below is now CHAIN-AWARE: it
 * runs bank and credit-card statements through their own gates and their own
 * chain, because the two families can never be joined into one run — see
 * `ReconciledChain`.
 */

import type {
  ParsedStatementRecord,
  StatementSourceType,
} from "@/lib/bank-statements/parsed-store";
import {
  reconcileBankBatch,
  reconcileBankStatement,
} from "@/lib/statement-parse/bank-statement";
import {
  reconcileCardBatch,
  reconcileCardStatement,
} from "@/lib/statement-parse/card-statement";
import {
  type ParsedFileRecord,
  summarizeFiles,
} from "@/lib/statement-parse/file-status";
import type {
  BatchReconCode,
  CardBatchReconCode,
  ParsedBankStatement,
  ParsedCardStatement,
  Reconciled,
  ReconIssue,
} from "@/lib/statement-parse/types";

/**
 * One file's state. `no_file`/`unparsed` carry no family — neither has a
 * `parsed_statements` row, so neither has a persisted `sourceType` to name a
 * family with, and inventing one (from a filename, from position, from the
 * sibling pass) would let a batch categorise while one of its files was still
 * in flight. `reconciled` and `failed` ARE tagged with the PERSISTED `source`
 * (see `summarizeParsedFiles` below), never sniffed from which balance fields
 * the parsed statement happens to carry: a family's own distinguishing field
 * can itself be the thing that failed to parse, and sniffing on it would
 * silently misfile a card statement as a bank one — the exact inversion this
 * whole document family exists to prevent.
 */
export type FileParseStatus =
  | { kind: "no_file" }
  | { kind: "unparsed" }
  | {
      kind: "reconciled";
      source: "bank";
      statement: Reconciled<ParsedBankStatement>;
    }
  | {
      kind: "reconciled";
      source: "credit_card";
      statement: Reconciled<ParsedCardStatement>;
    }
  | {
      kind: "failed";
      /**
       * Which family this file was parsed as, from the row's PERSISTED
       * `sourceType`, never sniffed.
       *
       * ⛔ PRESENT ON `failed` AND DELIBERATELY ABSENT ON `unparsed`/`no_file`.
       * A failed file has a `parsed_statements` row, so its family is a fact. An
       * unparsed one has no row at all, and inventing a family for it would let a
       * batch categorise while one of its files was still in flight.
       */
      source: StatementSourceType;
      reconCode: string | null;
      detail: string | null;
    };

/**
 * Reshape one stored row for the generic per-family summariser, narrowed to the
 * family its own persisted `sourceType` names.
 *
 * TWO NON-GENERIC FUNCTIONS RATHER THAN ONE GENERIC `toGenericRecord<T>` —
 * deliberately. A single `<T>` is chosen independently of the filter that makes
 * its cast sound, so nothing stops a third call site passing `T =
 * ParsedCardStatement` over a row already filtered to `sourceType === "bank"`;
 * the compiler would accept it, and only the reconcile gate downstream would
 * (today) catch the mismatch. This feature's whole point is that the wrong
 * reading should be a type error, so the family and the type it produces are
 * fixed together at each function's own call site instead.
 *
 * Each cast is safe rather than a shortcut: both callers below filter `rows` on
 * `sourceType` before calling the matching one of these, so a row reaching
 * `toCardRecord` genuinely holds `ParsedCardStatement` JSON. `ParsedStatementRecord.parsed`
 * is now typed as the union of both families (Task 10 widened it in parsed-store.ts,
 * once the transmission side had a card door of its own to write through), so each
 * cast below narrows a union member directly — no `unknown` hop needed any more, and
 * a genuinely wrong member (e.g. casting a bank row's `parsed` to `ParsedCardStatement`
 * with no `sourceType` filter first) is still the caller's mistake to avoid, not
 * something the type system alone can catch.
 */
function toBankRecord(
  row: ParsedStatementRecord,
): ParsedFileRecord<ParsedBankStatement> {
  return {
    filePath: row.filePath,
    reconCode: row.reconCode,
    detail: row.detail,
    parsed: row.parsed as ParsedBankStatement | null,
    parsedAt: row.parsedAt,
  };
}

function toCardRecord(
  row: ParsedStatementRecord,
): ParsedFileRecord<ParsedCardStatement> {
  return {
    filePath: row.filePath,
    reconCode: row.reconCode,
    detail: row.detail,
    parsed: row.parsed as ParsedCardStatement | null,
    parsedAt: row.parsedAt,
  };
}

/**
 * Summarise every file in a batch, index-aligned with `filePaths`.
 *
 * The generic engine (`summarizeFiles`) takes ONE `reconcile` function for its
 * whole call, so a single mixed-family batch cannot be summarised in one pass.
 * Instead every row is routed to its own pass by its PERSISTED `sourceType`
 * (never sniffed — see the note on `FileParseStatus` above), and a file's rows
 * can only ever populate ONE of the two passes: a file is parsed as one family
 * or the other, never both, so at most one pass reports anything but
 * `unparsed`/`no_file` for a given index.
 */
export function summarizeParsedFiles(
  filePaths: readonly (string | null)[],
  rows: readonly ParsedStatementRecord[],
): FileParseStatus[] {
  const bankRows = rows
    .filter((row) => row.sourceType === "bank")
    .map(toBankRecord);
  const cardRows = rows
    .filter((row) => row.sourceType === "credit_card")
    .map(toCardRecord);

  const bankStatuses = summarizeFiles(
    filePaths,
    bankRows,
    reconcileBankStatement,
  );
  const cardStatuses = summarizeFiles(
    filePaths,
    cardRows,
    reconcileCardStatement,
  );

  return filePaths.map((_, index) => {
    const bank = bankStatuses[index];
    const card = cardStatuses[index];
    // The bank-first check below reads like a tie-break between two statements
    // that could both be reconciled — it is not. A file's `sourceType` is set
    // ONCE, in `fileMetadata` at upload (lib/bank-statements/store.ts), and no
    // writer ever rewrites it — not even a re-parse, which reads the existing
    // batch row and writes a new `parsed_statements` row under the SAME
    // `sourceType`. So a given index can be `reconciled` under AT MOST ONE of
    // `bankStatuses`/`cardStatuses`, never both, regardless of how many times it
    // is re-parsed: the preference below is UNREACHABLE-AMBIGUOUS by
    // construction, not merely unlikely to matter in practice.
    if (bank.kind === "reconciled") {
      return { kind: "reconciled", source: "bank", statement: bank.statement };
    }
    if (card.kind === "reconciled") {
      return {
        kind: "reconciled",
        source: "credit_card",
        statement: card.statement,
      };
    }
    // Neither pass found a matching row for this path. Prefer whichever pass
    // actually attempted the file (a `failed` row is more informative than a
    // sibling pass's `unparsed`/`no_file`), falling back to the bank pass's
    // answer when both agree — which they always do for `no_file`/`unparsed`.
    if (bank.kind === "failed") return { ...bank, source: "bank" };
    if (card.kind === "failed") return { ...card, source: "credit_card" };
    return bank;
  });
}

/**
 * One continuous run of statements from ONE source, ready to be normalised.
 *
 * A chain rather than a flat list because two document families cannot be
 * chained together: a card's new balance has nothing to do with a current
 * account's opening balance, and treating them as one run is arithmetic that
 * can coincidentally pass. One chain per source type.
 */
export type ReconciledChain =
  | { source: "bank"; statements: readonly Reconciled<ParsedBankStatement>[] }
  | {
      source: "credit_card";
      statements: readonly Reconciled<ParsedCardStatement>[];
    };

/**
 * Whether a batch may be GROUPED — i.e. whether its spend lines can honestly
 * be treated as one continuous run of trading.
 *
 * ⚠️ "EVERY FILE RECONCILED" IS NOT SUFFICIENT, AND THAT IS THE WHOLE POINT OF
 * THIS FUNCTION. `reconcileBankBatch`/`reconcileCardBatch` exist because a
 * subbie who uploads April–June and August–March passes every individual
 * file's balance gate while silently understating a year of trading, and
 * because the same statement uploaded twice under two filenames reconciles
 * twice over — `groupCandidates` has no dedup, so those lines are counted
 * twice. One is an UNDER-claim, the other an OVER-claim, and neither leaves
 * anything on screen looking wrong.
 *
 * Shared for the same reason `summarizeParsedFiles` above is shared: FIVE
 * surfaces must reach the same verdict — the admin categorise route (which
 * transmits, `lib/bank-statements/pipeline.ts`'s `runCategorize`), the admin
 * batch-review reader (`loadBatchReview`, `lib/categorize-review/load.ts`),
 * `loadCaseProposals` (which shows a customer the totals), `summarizeBatchParse`
 * (`lib/admin/lead-detail.ts`, which feeds `categorizeDisabledReason` its
 * `chain` label rather than calling this function itself), and the automatic
 * pipeline's own step decider (`nextStep`, `lib/bank-statements/pipeline-steps.ts`).
 * (This used to say three, from before the automatic pipeline and the batch
 * reviewer existed — both read this verdict too, and the count was never
 * corrected.) What a second copy would drift about is whether a customer's
 * spend figures are complete, so there is exactly one copy.
 *
 * `statuses` is index-aligned with the batch's own file list (that is what
 * `summarizeParsedFiles` returns), so its length IS the batch's file count — a
 * zero-length batch is reported `incomplete`, never vacuously ready.
 *
 * Costs no model call and no read: it is arithmetic over statements already in
 * memory.
 */
export type BatchGroupingVerdict =
  /** Every file reconciled AND every chain joins up. Each chain is period-ordered. */
  | { kind: "ready"; chains: readonly ReconciledChain[] }
  /** At least one file is unparsed, failed or pathless — or the batch is empty. */
  | { kind: "incomplete"; reconciled: number; files: number }
  /** Every file reconciled, but the batch cannot be grouped. `reason` says why. */
  | { kind: "unchained"; reason: BatchUnchainedReason };

/**
 * Why a fully-reconciled batch still cannot be grouped.
 *
 * The distinction exists because the two send an operator to do different
 * things, and one of them used to be reported as the other. `broken` means go
 * and find the statement that is missing, duplicated or misread.
 * `period_unreadable` means the statements we hold may well be complete — we
 * simply could not read the period line off the one we have, so we cannot
 * prove it covers the year.
 *
 * ⚠️ `period_unreadable` is deliberately limited to a CHAIN of ONE, not a
 * BATCH of one. A batch of one bank statement plus one card statement is a
 * batch of TWO and two chains of ONE, and neither chain has a neighbour to gap
 * against — so the "no join to fail" argument is about a chain's own member
 * count, not the batch's. With two or more members IN THE SAME CHAIN an
 * unreadable period also means an ADJACENT PAIR went unchecked, which is the
 * missing-month case again — so that chain reports `broken`, the more serious
 * reading. Widening this to "every issue is missing_period" would quietly
 * downgrade that.
 */
export type BatchUnchainedReason = "broken" | "period_unreadable";

/**
 * Classify why one family's chain failed to join, from its own recon outcome.
 *
 * `ReconIssue<BatchReconCode | CardBatchReconCode>`, not `ReconIssue<string>` —
 * with the wider type a typo in the `"missing_period"` literal compared below
 * would compile silently and downgrade every `period_unreadable` chain to
 * `broken`. The literal union catches that typo at compile time instead.
 */
function chainFailureReason(
  memberCount: number,
  issues: readonly ReconIssue<BatchReconCode | CardBatchReconCode>[],
): BatchUnchainedReason {
  // Mirrors the single-statement argument above, but scoped to THIS chain's own
  // member count rather than the whole batch's — see `BatchUnchainedReason`.
  const periodUnreadable =
    memberCount === 1 &&
    issues.every((issue) => issue.code === "missing_period");
  return periodUnreadable ? "period_unreadable" : "broken";
}

export function assessBatchForGrouping(
  statuses: readonly FileParseStatus[],
): BatchGroupingVerdict {
  // Unchanged: a file we could not transcribe means the figures are not
  // complete, whatever family it belonged to.
  const reconciled = statuses.flatMap((status) =>
    status.kind === "reconciled" ? [status] : [],
  );
  if (statuses.length === 0 || reconciled.length !== statuses.length) {
    return {
      kind: "incomplete",
      reconciled: reconciled.length,
      files: statuses.length,
    };
  }

  // One chain per source. `empty_batch`/`empty_chain` are therefore
  // unreachable from here — a family with no statements contributes NO chain
  // rather than an empty one, which is exactly what makes a card-only batch
  // and a bank-only batch both valid.
  const chains: ReconciledChain[] = [];
  const reasons: BatchUnchainedReason[] = [];

  const bankMembers = reconciled.flatMap((status) =>
    status.source === "bank" ? [status.statement] : [],
  );
  if (bankMembers.length > 0) {
    const outcome = reconcileBankBatch(bankMembers);
    if (outcome.status === "reconciled") {
      chains.push({ source: "bank", statements: outcome.statements });
    } else {
      reasons.push(chainFailureReason(bankMembers.length, outcome.issues));
    }
  }

  const cardMembers = reconciled.flatMap((status) =>
    status.source === "credit_card" ? [status.statement] : [],
  );
  if (cardMembers.length > 0) {
    const outcome = reconcileCardBatch(cardMembers);
    if (outcome.status === "reconciled") {
      chains.push({ source: "credit_card", statements: outcome.statements });
    } else {
      reasons.push(chainFailureReason(cardMembers.length, outcome.issues));
    }
  }

  // `broken` wins over `period_unreadable` when different chains fail
  // differently: it is the more serious reading and sends an operator to look
  // for something real, rather than the narrower "we couldn't read a date".
  if (reasons.length > 0) {
    return {
      kind: "unchained",
      reason: reasons.includes("broken") ? "broken" : "period_unreadable",
    };
  }
  return { kind: "ready", chains };
}
