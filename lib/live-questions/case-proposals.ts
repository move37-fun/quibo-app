import type { UsableBankStatement } from "@/lib/bank-statements/running-balance-usable";
/**
 * Join EVERY batch a lead has sent into the proposals that become the
 * customer-facing questions (the live-questions step, above this module,
 * turns a `Proposal[]` plus the customer's answers into outstanding questions).
 *
 * Kept out of the page (Task 8 builds that) so this join is unit-testable
 * without rendering anything — it is pure orchestration over already-tested
 * pieces: the bank-statement store, the parsed-file and proposal summarisers,
 * and the merchant grouper. Mirrors the shape of the categorise route's own
 * step ordering (app/api/admin/bank-statements/[batchId]/categorize/route.ts),
 * reused here for a customer READ instead of an admin WRITE.
 *
 * Four rules, in order of how much damage getting them wrong would do:
 *
 * 1. EVERY batch, newest first (`listBatchIdsForLead()`) — NOT the newest
 *    batch alone. Changed 16 Sep 2026: since 11 Sep 2026 one submit posts ONE
 *    BATCH PER ACCOUNT (StatementUploadForm's own module doc — a batch still
 *    carries a single accountLabel and period), so a subbie naming several
 *    accounts on one form created several batches, and taking only the
 *    newest asked about ONE account while the rest were stored, parsed,
 *    disclosed to the processor, charged for, and never mentioned again.
 *    Merging reopens a double-counting risk if the same statement is sent
 *    twice — handled at the LINE level by `dedupeCandidateLines`, not by any
 *    per-batch or per-account-label rule (see that function's own doc for
 *    why a label-based rule cannot work here).
 * 2. `unavailable` is NEVER folded into `none`. Any `null` read (the batch
 *    list, the batch row, the parsed rows, the proposal rows) means "could
 *    not look" — telling a customer "nothing outstanding" during a read
 *    outage would be a false statement about their own tax return.
 * 3. Reconciliation is RE-DERIVED through `summarizeParsedFiles`, never
 *    trusted off a stored `outcome` column — the `Reconciled<T>` brand
 *    cannot survive jsonb. `assessBatchForGrouping` computes this PER
 *    DOCUMENT FAMILY (bank vs credit card — see its own doc comment), so a
 *    batch where one family's chain joined and the other failed or does not
 *    join is now `ready` on the USABLE family alone: a PARTIAL set of
 *    proposals IS a real, reachable outcome here, deliberately, since Task 2
 *    of the 2026-09-15 "partial categorisation" plan. That is an
 *    under-claim — real spend from the blocked family is simply missing
 *    from the figure — never the discredited over/under-claim this rule
 *    used to guard against (a batch-WIDE hole or double-count passing
 *    per-file reconciliation, still caught by `assessBatchForGrouping`'s
 *    own chain check). Disclosing to the customer that some documents could
 *    not be used and the figure may be incomplete is Task 5's job, not this
 *    module's — this module only decides whether ANY usable figure exists.
 *    That per-family rule is PER BATCH. Across batches the rule is stricter
 *    and lives in the loop below: a batch still `incomplete` holds the WHOLE
 *    case (it is going to become usable, and answering without it would hand
 *    back a figure missing a bank account), while a batch that can never
 *    chain contributes nothing but has its families named on
 *    `blockedFamilies`, so the figure declares what it leaves out.
 *    `awaiting_processing` is reserved for when NO batch is usable at
 *    all — every status still `unparsed`/`no_file`, a family's only files
 *    all failed with nothing else present, or every family that did parse
 *    fails to chain. "Incomplete" is checked against the batch's own file
 *    list (`getBatch`), not just the files a parse attempt happens to have
 *    a row for — a file nobody has parsed yet has no row at all, and
 *    judging completeness from rows alone would miss exactly that file and
 *    silently group only the others.
 * 4. No batch at all is `none` — genuinely nothing to ask about yet, and a
 *    labour-only subbie is entitled to that. A batch nobody has categorised
 *    yet is `awaiting_processing` instead: their statements exist and their
 *    expenses are missing from any figure computed right now, so this must
 *    read as "not ready", never as the same honest-empty state a bare "no
 *    upload" gets. The one exception is a batch that parsed and reconciled
 *    cleanly but genuinely holds no money-out lines — that IS a processed
 *    batch with an empty result, so it stays `none`.
 *
 * A case can hold statements across a tax-year boundary. Every reconciled
 * document remains evidence, but only spend dated inside the lead's year is
 * grouped into questions. A stored categorisation from a different year cannot
 * supply the classification for the current year's merchant group.
 */

import type { CoverageDocument } from "@/components/upload/StatementCoverage";
import {
  assessBatchForGrouping,
  type BlockedFamily,
  type FileParseStatus,
  mergeBlockedFamilies,
  summarizeParsedFiles,
} from "@/lib/bank-statements/parsed-status";
import {
  getParsedStatementsForBatch,
  type StatementSourceType,
} from "@/lib/bank-statements/parsed-store";
import { summarizeProposals } from "@/lib/bank-statements/proposal-status";
import {
  getProposalsForBatch,
  type ProposalRecord,
} from "@/lib/bank-statements/proposal-store";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { candidateLinesForVerdict } from "@/lib/expense-categorize/candidate-lines";
import { dedupeCandidateLines } from "@/lib/expense-categorize/dedupe-lines";
import { groupCandidates } from "@/lib/expense-categorize/merchant";
import { linesInTaxYear } from "@/lib/expense-categorize/tax-year-lines";
import type { CandidateLine, Proposal } from "@/lib/expense-categorize/types";
import { getLeadStore } from "@/lib/leads/store";
import type {
  ParsedCardStatement,
  Reconciled,
} from "@/lib/statement-parse/types";

export type CaseProposals =
  | {
      kind: "ready";
      proposals: readonly Proposal[];
      missingMerchantKeys: readonly string[];
      /**
       * The newest contributing batch, retained for older callers. A line's
       * `sourceBatchId` and `sourceFileIndex` identify its own source.
       *
       * Returned so the page can let the subbie open the statement behind a
       * payment, through `POST /api/dashboard/documents/file-url`, which takes
       * this id with the index and resolves the path server-side. Carried as an
       * ID rather than the file list itself: that route refuses a
       * client-supplied path, so a path here would be both unusable and a
       * storage reference on a customer screen.
       */
      batchId: string;

      /**
       * What those documents are called, in `sourceFileIndex` order.
       *
       * ⚠️ A NAME IS NOT A PATH. The route still refuses a client-supplied
       * storage path and resolves it server-side from the batch id plus an
       * index, so this is a LABEL for a control and never an address. The
       * names are already printed on this very page by `ParseProgressList`'s
       * own document list, so this adds no disclosure: it puts the name where
       * the payment is.
       *
       * The newest contributing batch's names. Older lines use `sourceBatches`
       * with their own batch id, so a card upload cannot relabel a bank debit.
       */
      fileNames: readonly string[];

      /** File names for every contributing batch, including older bank uploads. */
      sourceBatches: readonly {
        batchId: string;
        fileNames: readonly string[];
        fileFamilies?: readonly (StatementSourceType | null)[];
      }[];

      /** Index-aligned typed source metadata; absent legacy values remain unknown. */
      fileFamilies: readonly (StatementSourceType | null)[];
      /** All contributing batches' display-only statement periods and audited addresses. */
      coverageFiles: readonly CoverageDocument[];

      /**
       * How many documents these questions were built from, and when they
       * arrived — so the screen can NAME the case it is showing.
       *
       * ⚠️ ADDED BECAUSE THE PAGE WAS UNIDENTIFIABLE. A sign-in link that opened
       * an empty case rendered the "still being checked" notice beside a single
       * question, which is indistinguishable from a parsing failure; an hour was
       * lost to it on 10 Sep 2026. A count and a date settle it at a glance.
       *
       * ⛔ A COUNT AND A DATE ONLY. No filename, no storage path, no money — the
       * same boundary lib/upload/parse-progress.ts holds for the pre-account
       * surface. `getBatch` is already called above, so this costs no extra read.
       */
      fileCount: number;
      uploadedAt: string;
      /**
       * Every document family the batch could not use, straight off the
       * `assessBatchForGrouping` verdict already computed below — NEVER
       * re-derived from a count of failed files, so it cannot disagree with
       * what was actually excluded from `proposals`.
       *
       * Empty when every family present was usable. The customer-facing
       * disclosure ("some documents could not be used") is
       * `components/dashboard/BlockedDocumentsNotice.tsx`'s job — this field
       * only carries the fact across, the same boundary `missingMerchantKeys`
       * already holds.
       */
      blockedFamilies: readonly BlockedFamily[];
    }
  /** Nothing was ever uploaded. Legitimate — a labour-only subbie has no
   * bank statements, and is entitled to authorise a return with no
   * bank-derived expenses. */
  | { kind: "none" }
  /**
   * Statements WERE uploaded but have not become claims: not categorised
   * yet, unreconciled, or an incomplete batch.
   *
   * Split out from `none` deliberately (Task 13). The two used to share a
   * value, and a guard written against `none` alone would block the
   * labour-only subbie above — who is entitled to proceed — while doing
   * nothing for the person whose expenses are sitting unprocessed. That is
   * exactly backwards: it strands the person who did nothing wrong and
   * silently lets the dangerous case through. Callers that must not
   * authorise on a partial figure (the authorise route) refuse on this
   * AND on `unavailable`; callers that only render the empty state ("no
   * batch yet") must treat this as distinct from `none` too.
   */
  | { kind: "awaiting_processing" }
  | { kind: "unavailable" };

/**
 * Load the proposals for EVERY bank-statement batch a lead has sent, merged
 * into one set.
 *
 * Returns `unavailable` on any read failure (never `none` or
 * `awaiting_processing`); `none` when there is genuinely nothing to ask
 * about yet — no batch at all, or every usable batch reconciled cleanly but
 * held no money-out lines; `awaiting_processing` when at least one batch
 * exists but NONE has become claims yet — unreconciled, incomplete, or not
 * yet categorised; `ready` with the regrouped, re-branded proposals
 * otherwise, built from whichever batches turned out usable.
 */
/**
 * Which document families a batch actually holds, in a stable order.
 *
 * Read off the per-file statuses rather than the batch's own file metadata,
 * because only a file that parsed tells us what family it turned out to be.
 */
function familiesIn(
  statuses: readonly FileParseStatus[],
): readonly StatementSourceType[] {
  const seen = new Set<StatementSourceType>();
  for (const status of statuses) {
    if (
      status.kind === "reconciled" ||
      status.kind === "running_balances_verified"
    )
      seen.add(status.source);
  }
  return [...seen];
}

export async function loadCaseProposals(
  leadId: string,
  options: { allowIncompleteForQuestions?: boolean } = {},
): Promise<CaseProposals> {
  const store = getBankStatementStore();

  // ⚠️ EVERY BATCH, NEWEST FIRST — NOT THE NEWEST BATCH (changed 16 Sep
  // 2026). `listBatchIdsForLead` is newest-first and returns `null` (never
  // `[]`) on a read failure. See the module doc for why "newest only" is no
  // longer right now that one submit can post several batches (one per
  // account).
  const batchIds = await store.listBatchIdsForLead(leadId);
  if (batchIds === null) return { kind: "unavailable" };
  if (batchIds.length === 0) return { kind: "none" };
  const taxYear = await getLeadStore()
    .taxYearFor(leadId)
    .catch(() => null);
  if (!taxYear) return { kind: "unavailable" };

  // Every document family named by a batch that could never be used, so the
  // figure can declare what it excludes. Populated only for `unchained`
  // batches: an `incomplete` one holds the whole case instead (see the loop).
  const unusableFamilies: BlockedFamily[] = [];
  // Per-batch results, newest first (the order batchIds is already in).
  // `contributing` holds only the batches that turned out `ready`.
  const contributing: {
    batchId: string;
    lines: readonly CandidateLine[];
    fileCount: number;
    fileNames: readonly string[];
    fileFamilies: readonly (StatementSourceType | null)[];
    coverageFiles: readonly CoverageDocument[];
    uploadedAt: string;
    blockedFamilies: readonly BlockedFamily[];
  }[] = [];
  const proposalRows: ProposalRecord[] = [];

  for (const batchId of batchIds) {
    // The batch's own file list is the authoritative "how many files SHOULD
    // exist" — a file nobody has attempted to parse yet has zero rows, and
    // judging completeness from rows alone would silently ignore it rather
    // than flag the batch as incomplete.
    const batch = await store.getBatch(batchId);
    // A batch id that came straight out of listBatchIdsForLead should exist;
    // `null` here means the read itself failed, not "no such batch" — treat
    // it the same as any other read failure rather than a genuine absence,
    // and never a partial merge that would under-claim silently by simply
    // skipping the unreadable batch.
    if (batch === null) return { kind: "unavailable" };

    const parsedRows = await getParsedStatementsForBatch(batchId);
    if (parsedRows === null) return { kind: "unavailable" };

    // Rule 3: re-derive reconciliation for every file the batch holds — not
    // just the ones a row happens to exist for — and require at least one
    // document family's own chain to CHAIN, not merely for every file in it
    // to reconcile individually. Both live in `assessBatchForGrouping` (see
    // its own doc comment for the per-family rule, Task 2 of the 2026-09-15
    // "partial categorisation" plan), shared with the admin categorise
    // route and `categorizeDisabledReason`.
    //
    // ⚠️ A PARTIAL SET OF PROPOSALS IS A REAL OUTCOME, ON PURPOSE. `ready`
    // does not mean every family reconciled — it means AT LEAST ONE did. A
    // batch with a hole WITHIN one family's own chain (or the same month
    // twice within it) still refuses that family's own chain, exactly as
    // before; a failure confined to one family does not take the whole
    // batch down with it. So `verdict.kind === "ready"` here can mean "bank
    // reconciled, cards did not (or vice versa)" — an under-claim (real
    // spend from the blocked family is simply absent from the figure),
    // never a fabricated or double-counted one. Telling the customer some
    // of their documents could not be used is `BlockedDocumentsNotice`'s
    // job — this function only decides whether ANY honest figure exists
    // from this batch. A batch that is not ready contributes nothing and
    // blocks nothing; if NO batch turns out ready we report
    // `awaiting_processing` below, exactly as before.
    const filePaths = batch.files.map((file) => file.path ?? null);
    const statuses = summarizeParsedFiles(filePaths, parsedRows);
    const verdict = assessBatchForGrouping(statuses);

    // ⛔ A BATCH THAT IS NOT READY IS NEVER SILENTLY SKIPPED. The two ways it
    // can fail are not alike, and merging made the difference matter: before
    // this function looked past the newest batch, an unusable batch WAS the
    // case, so either way the answer was "not yet". Now a second batch can
    // carry the case while this one is quietly dropped, and a dropped batch
    // is a whole bank account missing from a figure the subbie authorises and
    // is charged for, with nothing on screen saying so. That is the same
    // invisible under-claim this merge exists to end, moved to the other end
    // of it.
    if (verdict.kind === "incomplete") {
      if (
        options.allowIncompleteForQuestions &&
        statuses.length > 0 &&
        !statuses.some((status) => status.kind === "unparsed")
      ) {
        for (const source of new Set(
          batch.files.map((file) => file.sourceType ?? "bank"),
        )) {
          unusableFamilies.push({ source, reason: "unreadable" });
        }
        continue;
      }

      // TEMPORARY: still parsing, or a file nothing has attempted yet. It is
      // going to become usable, so hold the whole case rather than answer
      // with a figure that is about to change. This is exactly what the
      // pre-merge code did when the newest batch was incomplete.
      return { kind: "awaiting_processing" };
    }
    if (verdict.kind === "unchained") {
      // PERMANENT without new documents: every file reconciled and no family's
      // chain joins up. Holding for ever would strand the case, so this batch
      // contributes no lines, but it must still be SAID. Every family it holds
      // goes on the blocked list, which is what `BlockedDocumentsNotice`
      // renders, so the figure declares what it leaves out instead of quietly
      // shrinking. Same compensating control the per-family rule already uses.
      for (const source of familiesIn(statuses)) {
        unusableFamilies.push({ source, reason: verdict.reason });
      }
      continue;
    }

    // Coverage includes every document even when only part of a batch can be used.
    const usableSources = new Set(verdict.chains.map((chain) => chain.source));
    const coverageFiles: CoverageDocument[] = batch.files.map((file, index) => {
      const status = statuses[index];
      const readable =
        status?.kind === "reconciled" && usableSources.has(status.source);
      return {
        name: file.name,
        family:
          status && "source" in status
            ? status.source
            : (file.sourceType ?? null),
        state: readable
          ? "read"
          : status?.kind === "held"
            ? "held"
            : status?.kind === "failed"
              ? "unreadable"
              : "waiting",
        periodStart: readable ? (status.statement.periodStart ?? null) : null,
        periodEnd: readable ? (status.statement.periodEnd ?? null) : null,
        address: file.path
          ? { kind: "batch_index", groupId: batchId, index }
          : null,
      };
    });

    // Which file of the batch each reconciled statement came from, so a
    // payment on screen can be traced back to the document it was
    // transcribed from.
    //
    // The SAME derivation `loadBatchReview` uses, and sound for the same
    // reason: `summarizeParsedFiles` documents its result as index-aligned
    // with `filePaths`, and its `no_file` kind exists precisely to preserve
    // that alignment rather than drop a pathless file and shift everything
    // after it. Keyed on the statement OBJECT because `reconcileBankBatch`
    // re-sorts by period start — the order changes, the references do not.
    //
    // A file the batch lists with no path is skipped rather than mapped to
    // its position: its index would address a document that cannot be
    // opened.
    const indexByStatement = new Map<
      UsableBankStatement | Reconciled<ParsedCardStatement>,
      number
    >();
    statuses.forEach((status, index) => {
      if (
        (status.kind === "reconciled" ||
          status.kind === "running_balances_verified") &&
        filePaths[index]
      ) {
        indexByStatement.set(status.statement, index);
      }
    });

    const rows = await getProposalsForBatch(batchId);
    if (rows === null) return { kind: "unavailable" };
    proposalRows.push(
      ...rows.filter((row) => row.taxYear == null || row.taxYear === taxYear),
    );

    const scopedLines = linesInTaxYear(
      candidateLinesForVerdict(
        verdict,
        (statement) => indexByStatement.get(statement) ?? null,
      ),
      taxYear,
    );
    if (scopedLines === null) return { kind: "unavailable" };

    contributing.push({
      batchId,
      lines: scopedLines.map((line) =>
        line.sourceFileIndex == null
          ? line
          : { ...line, sourceBatchId: batchId },
      ),
      fileCount: batch.files.length,
      // Index-aligned with `files` by construction, which is what
      // `sourceFileIndex` indexes into.
      fileNames: batch.files.map((f) => f.name),
      fileFamilies: batch.files.map((f) => f.sourceType ?? null),
      coverageFiles,
      uploadedAt: batch.uploadedAt,
      // Straight off the verdict already in hand for THIS batch — never a
      // second derivation, so this can never disagree with which family
      // actually produced this batch's contribution to `proposals`.
      blockedFamilies: verdict.blocked,
    });
  }

  if (contributing.length === 0) return { kind: "awaiting_processing" };

  // Grouped ONCE over every contributing batch's lines, never per batch and
  // concatenated: grouping is by merchant key, so per-batch grouping would
  // give one merchant two cards and ask the subbie about it twice.
  // `dedupeCandidateLines` runs first so the same statement sent twice
  // (across two batches, or via one re-upload) is not double-counted — see
  // that function's own doc for why line identity, not a batch or
  // account-label rule, is what has to catch it.
  const groups = groupCandidates(
    dedupeCandidateLines(contributing.flatMap((b) => b.lines)),
  );
  // Exception to the rule above: every usable batch DID parse and reconcile
  // cleanly, and genuinely has no outgoings — a processed empty result, not
  // an unprocessed one, so it stays `none`.
  if (groups.length === 0) return { kind: "none" };

  // Rule 4: usable batches nobody has categorised yet have real expenses
  // sitting unprocessed, not "nothing to ask about yet" — same reasoning as
  // the verdict check above.
  const summary = summarizeProposals(groups, proposalRows);
  if (!summary.attempted) return { kind: "awaiting_processing" };

  const [newest] = contributing;
  return {
    kind: "ready",
    proposals: summary.proposals,
    missingMerchantKeys: summary.missingMerchantKeys,
    // The newest batch for legacy consumers; sourced lines name their own.
    batchId: newest.batchId,
    fileNames: newest.fileNames,

    sourceBatches: contributing.map(({ batchId, fileNames, fileFamilies }) => ({
      batchId,
      fileNames,
      fileFamilies,
    })),

    fileFamilies: newest.fileFamilies,
    coverageFiles: contributing.flatMap((batch) => batch.coverageFiles),

    fileCount: contributing.reduce((total, b) => total + b.fileCount, 0),
    // ⚠️ THE NEWEST CONTRIBUTING BATCH'S. In the common case every batch was
    // posted seconds apart by one submit, so this is simply when they
    // arrived. Where a subbie added statements days later it names the
    // latest arrival, which is the weaker true claim rather than a date no
    // batch has.
    uploadedAt: newest.uploadedAt,
    // Every family we could not use, from the contributing batches AND from
    // any batch that could never chain at all. Deduped by family, because the
    // notice this feeds renders one label per entry: see
    // `mergeBlockedFamilies`. Contributing batches come first so a family
    // blocked in both places keeps the newer, more specific reason.
    blockedFamilies: mergeBlockedFamilies([
      ...contributing.map((b) => b.blockedFamilies),
      unusableFamilies,
    ]),
  };
}
