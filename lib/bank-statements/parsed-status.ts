import { assessRunningBalance } from "@/lib/statement-parse/running-balance";
import {
  currentSourceValidation,
  groupUsableBankStatements,
  type SourceVerifiedRunningBalanceStatement,
  sourceVerifiedBank,
  type UsableBankStatement,
} from "./running-balance-usable";
/**
 * Bank- and card-statement parse-status helpers. The per-file summariser itself
 * lives in lib/statement-parse/file-status.ts, shared with the CIS side — see that
 * module's doc for the full rationale (re-derivation, the two-map dedup, the
 * `no_file` index guard). `assessBatchForGrouping` runs bank and credit-card
 * statements through their own evidence gates; bank date gaps are allowed and
 * surfaced as coverage, while credit-card chain rules remain unchanged.
 */

import type {
  ParsedStatementRecord,
  StatementSourceType,
} from "@/lib/bank-statements/parsed-store";
import { reconcileBankStatement } from "@/lib/statement-parse/bank-statement";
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
  | { kind: "source_verification_pending"; source: "bank" }
  | {
      kind: "source_verification_failed";
      source: "bank";
      reconCode: string;
      detail: string;
    }
  | {
      kind: "running_balances_verified";
      source: "bank";
      statement: SourceVerifiedRunningBalanceStatement;
    }
  | { kind: "no_file" }
  | { kind: "unparsed" }
  | { kind: "held"; source: StatementSourceType }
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
    held: row.outcome === "held",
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
    held: row.outcome === "held",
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
    if (bank.kind === "held") return { kind: "held", source: "bank" };
    if (card.kind === "held") {
      return { kind: "held", source: "credit_card" };
    }
    // Neither pass found a matching row for this path. Prefer whichever pass
    // actually attempted the file (a `failed` row is more informative than a
    // sibling pass's `unparsed`/`no_file`), falling back to the bank pass's
    // answer when both agree — which they always do for `no_file`/`unparsed`.
    if (bank.kind === "failed") {
      const latest = rows
        .filter(
          (row) =>
            row.sourceType === "bank" && row.filePath === filePaths[index],
        )
        .at(-1);
      if (
        latest?.sourceValidationEnabled &&
        latest.parsed &&
        assessRunningBalance(latest.parsed as ParsedBankStatement).kind ===
          "candidate"
      ) {
        const verified = sourceVerifiedBank(latest);
        if (verified)
          return {
            kind: "running_balances_verified",
            source: "bank",
            statement: verified,
          };
        const validation = currentSourceValidation(latest);
        if (validation?.result.kind === "rejected")
          return {
            kind: "source_verification_failed",
            source: "bank",
            reconCode: validation.result.reason,
            detail:
              "The statement could not be verified against its source PDF.",
          };
        return { kind: "source_verification_pending", source: "bank" };
      }
      return { ...bank, source: "bank" };
    }
    if (card.kind === "failed") return { ...card, source: "credit_card" };
    return bank;
  });
}

/**
 * A set of reconciled statements from ONE source, ready to be normalised.
 *
 * A chain rather than a flat list because two document families cannot be
 * chained together: a card's new balance has nothing to do with a current
 * account's opening balance, and treating them as one run is arithmetic that
 * can coincidentally pass. One chain per source type.
 */
export type ReconciledChain =
  | { source: "bank"; statements: readonly UsableBankStatement[] }
  | {
      source: "credit_card";
      statements: readonly Reconciled<ParsedCardStatement>[];
    };

/**
 * Whether the reconciled statement lines in a batch may be grouped safely.
 *
 * "EVERY FILE RECONCILED" is not sufficient: the same statement uploaded twice
 * under two filenames reconciles twice over, and `groupCandidates` has no dedup.
 * Overlaps remain blocked. A gap between valid bank statements is allowed here
 * and represents partial coverage, not an integrity failure. Coverage surfaces
 * must keep the uncovered tax-year periods visible.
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
  /**
   * At least one family's own chain joined up. `chains` holds only the USABLE
   * families (Task 2, 15 Sep 2026); `blocked` names every family that could
   * not be used, and why, so a batch with good bank statements and unreadable
   * card statements still reaches categorisation on the bank chain alone.
   * Each usable chain is period-ordered.
   */
  | {
      kind: "ready";
      chains: readonly ReconciledChain[];
      blocked: readonly BlockedFamily[];
    }
  /**
   * No family was usable, and at least one status is `unparsed`/`no_file`/
   * `failed` — or the batch is empty. Parsing is not finished, or a file is
   * unusable, so this is never a per-family question.
   */
  | { kind: "incomplete"; reconciled: number; files: number }
  /**
   * No family was usable, every status is `reconciled`, and no family's chain
   * joins. `reason` says why (see `BatchUnchainedReason`).
   */
  | { kind: "unchained"; reason: BatchUnchainedReason };

/**
 * One family, present in the batch, that could not be used — either because
 * one of its files failed to reconcile at all (`unreadable`), or because
 * every one of its files reconciled individually but its own chain still does
 * not join (the chain's own `BatchUnchainedReason`).
 */
export interface BlockedFamily {
  source: StatementSourceType;
  reason: "unreadable" | "held" | BatchUnchainedReason;
}

/**
 * Why a fully-reconciled batch still cannot be grouped.
 *
 * The distinction exists because the two send an operator to do different
 * things, and one of them used to be reported as the other. `broken` means go
 * and resolve an overlap or an adjacent balance mismatch; a date gap alone is
 * valid partial coverage and is not a grouping failure.
 * `period_unreadable` means the statements we hold may well be complete — we
 * simply could not read the period line off the one we have, so we cannot
 * prove it covers the year.
 *
 * ⚠️ `period_unreadable` is deliberately limited to a CHAIN of ONE, not a
 * BATCH of one. A batch of one bank statement plus one card statement is a
 * batch of TWO and two chains of ONE, and neither chain has a neighbour to gap
 * against — so the "no join to fail" argument is about a chain's own member
 * count, not the batch's. With two or more members in the same family, an
 * unreadable period prevents us from ruling out overlap, so that family reports
 * `broken`, the more serious reading. Widening this to "every issue is
 * missing_period" would quietly downgrade that.
 */
export type BatchUnchainedReason = "broken" | "period_unreadable";

/**
 * Merge several batches' blocked-family lists into one, at most one entry per
 * family.
 *
 * ⚠️ THE DEDUPE IS NOT COSMETIC, WHICH IS WHY IT LIVES HERE RATHER THAN IN EITHER
 * CALLER. `BlockedDocumentsNotice` renders one label per entry and does no
 * deduping of its own, so two batches that each block credit cards would tell
 * the subbie we could not use "your credit card statements and credit card
 * statements". That notice is the entire compensating control for a partial
 * figure (see the `loadCaseProposals` trap in .claude/rules/expense-pipeline.md),
 * so garbling it undermines the one sentence that makes an incomplete claim
 * honest.
 *
 * Shared by `loadCaseProposals` (the questions surface) and `buildParseProgress`
 * (the progress surface) so the two cannot drift about what a subbie is told
 * about their own evidence, which is the same reason `assessBatchForGrouping`
 * itself is shared.
 *
 * FIRST ENTRY WINS, and both callers pass their batches newest first, so the
 * reason shown is the newest one we hold for that family.
 */
export function mergeBlockedFamilies(
  lists: readonly (readonly BlockedFamily[])[],
): readonly BlockedFamily[] {
  const bySource = new Map<StatementSourceType, BlockedFamily>();
  for (const list of lists) {
    for (const family of list) {
      if (!bySource.has(family.source)) bySource.set(family.source, family);
    }
  }
  return [...bySource.values()];
}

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

/**
 * ⚠️ THIS USED TO FAIL THE WHOLE BATCH FOR ONE BAD FILE, AND THAT WAS THE BUG.
 * A subbie who sent good bank statements and unreadable card statements got
 * nothing categorised at all, because the verdict was computed over the batch
 * rather than over each family's own chain. The gates have not moved: a family is
 * usable only when every one of ITS files reconciled and ITS chain joins. What
 * changed is that one family's failure no longer discards another family's
 * perfectly good run.
 *
 * ⛔ `unparsed` AND `no_file` STILL BLOCK THE WHOLE BATCH. They carry no
 * `source`, because neither has a `parsed_statements` row to name one, and
 * guessing a family for a file still in flight would let a batch categorise
 * before it was finished.
 */
export function assessBatchForGrouping(
  statuses: readonly FileParseStatus[],
): BatchGroupingVerdict {
  // Rule 1: `unparsed`/`no_file` anywhere, or an empty batch, still blocks
  // everything — parsing is not finished, or a file is unusable, and neither
  // is a per-family question.
  const reconciled = statuses.flatMap((status) =>
    status.kind === "reconciled" || status.kind === "running_balances_verified"
      ? [status]
      : [],
  );
  const hasUnattributedFile = statuses.some(
    (status) =>
      status.kind === "unparsed" ||
      status.kind === "no_file" ||
      status.kind === "source_verification_pending",
  );
  if (statuses.length === 0 || hasUnattributedFile) {
    return {
      kind: "incomplete",
      reconciled: reconciled.length,
      files: statuses.length,
    };
  }

  // Rule 2 onward: every remaining status is `reconciled`, `failed` or `held`, each
  // carrying a `source` — partition each family separately, so one family's
  // failure can no longer discard another family's chain.
  //
  // `empty_batch`/`empty_chain` are unreachable from the reconcile calls below
  // — a family with no reconciled members either contributes no chain (it was
  // never present) or is already blocked as `unreadable` (it was present only
  // as a failure), so `reconcileBankBatch`/`reconcileCardBatch` are never
  // called with zero statements.
  const chains: ReconciledChain[] = [];
  const blocked: BlockedFamily[] = [];
  let anyFailed = false;

  const bankFailed = statuses.some(
    (status) =>
      (status.kind === "failed" ||
        status.kind === "source_verification_failed") &&
      status.source === "bank",
  );
  const bankHeld = statuses.some(
    (status) => status.kind === "held" && status.source === "bank",
  );
  const bankMembers = reconciled.flatMap((status) =>
    status.source === "bank" ? [status.statement] : [],
  );
  if (bankFailed) {
    // Rule 3: a family holding a failure is blocked as `unreadable`, whether
    // or not it also holds reconciled members.
    anyFailed = true;
    blocked.push({ source: "bank", reason: "unreadable" });
  } else if (bankMembers.length > 0) {
    const outcome = groupUsableBankStatements(bankMembers);
    if (outcome.status === "usable") {
      chains.push({ source: "bank", statements: outcome.statements });
    } else {
      blocked.push({
        source: "bank",
        reason: chainFailureReason(bankMembers.length, outcome.issues),
      });
    }
    if (bankHeld) blocked.push({ source: "bank", reason: "held" });
  } else if (bankHeld) {
    blocked.push({ source: "bank", reason: "held" });
  }

  const cardFailed = statuses.some(
    (status) => status.kind === "failed" && status.source === "credit_card",
  );
  const cardHeld = statuses.some(
    (status) => status.kind === "held" && status.source === "credit_card",
  );
  const cardMembers = reconciled.flatMap((status) =>
    status.source === "credit_card" ? [status.statement] : [],
  );
  if (cardFailed) {
    anyFailed = true;
    blocked.push({ source: "credit_card", reason: "unreadable" });
  } else if (cardMembers.length > 0) {
    const outcome = reconcileCardBatch(cardMembers);
    if (outcome.status === "reconciled") {
      chains.push({ source: "credit_card", statements: outcome.statements });
    } else {
      blocked.push({
        source: "credit_card",
        reason: chainFailureReason(cardMembers.length, outcome.issues),
      });
    }
    if (cardHeld) blocked.push({ source: "credit_card", reason: "held" });
  } else if (cardHeld) {
    blocked.push({ source: "credit_card", reason: "held" });
  }

  // Rule 4: at least one usable chain gives `ready`, carrying the usable
  // chains and every blocked family alongside them.
  if (chains.length > 0 || statuses.every((status) => status.kind === "held")) {
    return { kind: "ready", chains, blocked };
  }

  // Rule 5: no usable chain. `incomplete` when a failure is why (we could not
  // read everything), `unchained` when every status reconciled individually
  // but nothing joins (we read it all and it does not join) — the two are not
  // interchangeable, see the warning on `BatchGroupingVerdict`'s `incomplete`
  // and `unchained` members.
  if (anyFailed) {
    return {
      kind: "incomplete",
      reconciled: reconciled.length,
      files: statuses.length,
    };
  }

  // `broken` wins over `period_unreadable` when different families fail
  // differently: it is the more serious reading and sends an operator to look
  // for something real, rather than the narrower "we couldn't read a date".
  const reasons = blocked
    .map((family) => family.reason)
    .filter(
      (reason): reason is BatchUnchainedReason =>
        reason !== "unreadable" && reason !== "held",
    );
  return {
    kind: "unchained",
    reason: reasons.includes("broken") ? "broken" : "period_unreadable",
  };
}
