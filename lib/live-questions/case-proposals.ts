/**
 * Join a lead's newest bank-statement batch into the proposals that become
 * the customer-facing questions (the live-questions step, above this module,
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
 * 1. NEWEST batch only (`listBatchIdsForLead()[0]`). A re-upload supersedes
 *    an earlier attempt, so proposals are never merged across batches.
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
 *    `awaiting_processing` is reserved for when NO family is usable at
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
 * `categorize_proposals.tax_year` is deliberately NOT filtered on here, even
 * though the write path refuses a lead with no year (409
 * `lead_missing_tax_year`). The column records which year a proposal was made
 * FOR, and the batch id it is joined on already scopes the read to one upload —
 * a batch belongs to exactly one year's worth of statements, so filtering by
 * year could only ever drop rows, never disambiguate them. If a case ever
 * spans years, the batch is the unit that splits, not this query.
 */

import {
  assessBatchForGrouping,
  type BlockedFamily,
  summarizeParsedFiles,
} from "@/lib/bank-statements/parsed-status";
import { getParsedStatementsForBatch } from "@/lib/bank-statements/parsed-store";
import { summarizeProposals } from "@/lib/bank-statements/proposal-status";
import { getProposalsForBatch } from "@/lib/bank-statements/proposal-store";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { candidateLinesForVerdict } from "@/lib/expense-categorize/candidate-lines";
import { groupCandidates } from "@/lib/expense-categorize/merchant";
import type { Proposal } from "@/lib/expense-categorize/types";
import type {
  ParsedBankStatement,
  ParsedCardStatement,
  Reconciled,
} from "@/lib/statement-parse/types";

export type CaseProposals =
  | {
      kind: "ready";
      proposals: readonly Proposal[];
      missingMerchantKeys: readonly string[];
      /**
       * The batch these proposals were grouped from — what a line's
       * `sourceFileIndex` indexes into.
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
 * Load the proposals for a lead's most recent bank-statement batch.
 *
 * Returns `unavailable` on any read failure (never `none` or
 * `awaiting_processing`); `none` when there is genuinely nothing to ask
 * about yet — no batch at all, or a batch that reconciled cleanly but holds
 * no money-out lines; `awaiting_processing` when a batch EXISTS but has not
 * yet become claims — unreconciled, incomplete, or not yet categorised;
 * `ready` with the regrouped, re-branded proposals otherwise.
 */
export async function loadCaseProposals(
  leadId: string,
): Promise<CaseProposals> {
  const store = getBankStatementStore();

  // Rule 1: newest batch only. listBatchIdsForLead is newest-first, and
  // returns `null` (never `[]`) on a read failure.
  const batchIds = await store.listBatchIdsForLead(leadId);
  if (batchIds === null) return { kind: "unavailable" };
  if (batchIds.length === 0) return { kind: "none" };
  const [batchId] = batchIds;

  // The batch's own file list is the authoritative "how many files SHOULD
  // exist" — a file nobody has attempted to parse yet has zero rows, and
  // judging completeness from rows alone would silently ignore it rather
  // than flag the batch as incomplete.
  const batch = await store.getBatch(batchId);
  // A batch id that came straight out of listBatchIdsForLead should exist;
  // `null` here means the read itself failed, not "no such batch" — treat
  // it the same as any other read failure rather than a genuine absence.
  if (batch === null) return { kind: "unavailable" };

  const parsedRows = await getParsedStatementsForBatch(batchId);
  if (parsedRows === null) return { kind: "unavailable" };

  // Rule 3: re-derive reconciliation for every file the batch holds — not
  // just the ones a row happens to exist for — and require at least one
  // document family's own chain to CHAIN, not merely for every file in it to
  // reconcile individually. Both live in `assessBatchForGrouping` (see its
  // own doc comment for the per-family rule, Task 2 of the 2026-09-15
  // "partial categorisation" plan), shared with the admin categorise route
  // and `categorizeDisabledReason`.
  //
  // ⚠️ A PARTIAL SET OF PROPOSALS IS NOW A REAL OUTCOME, ON PURPOSE. `ready`
  // no longer means every family reconciled — it means AT LEAST ONE did.
  // A batch with a hole WITHIN one family's own chain (or the same month
  // twice within it) still refuses that family's own chain, exactly as
  // before; what changed is that a failure confined to one family no longer
  // takes the whole batch down with it. So `verdict.kind === "ready"` here
  // can mean "bank reconciled, cards did not (or vice versa)" — an
  // under-claim (real spend from the blocked family is simply absent from
  // the figure), never a fabricated or double-counted one. Telling the
  // customer some of their documents could not be used, so the figure may be
  // incomplete, is Task 5's job — this function only decides whether ANY
  // honest figure exists yet. `awaiting_processing` remains correct for
  // everything short of that: no family usable at all (nothing parsed
  // cleanly enough, or every family that did fails to chain).
  const filePaths = batch.files.map((file) => file.path ?? null);
  const statuses = summarizeParsedFiles(filePaths, parsedRows);
  const verdict = assessBatchForGrouping(statuses);
  if (verdict.kind !== "ready") return { kind: "awaiting_processing" };

  // Which file of the batch each reconciled statement came from, so a payment on
  // screen can be traced back to the document it was transcribed from.
  //
  // The SAME derivation `loadBatchReview` uses, and sound for the same reason:
  // `summarizeParsedFiles` documents its result as index-aligned with `filePaths`,
  // and its `no_file` kind exists precisely to preserve that alignment rather than
  // drop a pathless file and shift everything after it. Keyed on the statement
  // OBJECT because `reconcileBankBatch` re-sorts by period start — the order
  // changes, the references do not.
  //
  // A file the batch lists with no path is skipped rather than mapped to its
  // position: its index would address a document that cannot be opened.
  const indexByStatement = new Map<
    Reconciled<ParsedBankStatement> | Reconciled<ParsedCardStatement>,
    number
  >();
  statuses.forEach((status, index) => {
    if (status.kind === "reconciled" && filePaths[index]) {
      indexByStatement.set(status.statement, index);
    }
  });

  const groups = groupCandidates(
    candidateLinesForVerdict(
      verdict,
      (statement) => indexByStatement.get(statement) ?? null,
    ),
  );
  // Exception to the rule above: this batch DID parse and reconcile cleanly,
  // and genuinely has no outgoings — a processed batch with an empty result,
  // not an unprocessed one, so it stays `none`.
  if (groups.length === 0) return { kind: "none" };

  // Rule 4: a fully-reconciled batch nobody has categorised yet has real
  // expenses sitting unprocessed, not "nothing to ask about yet" — same
  // reasoning as the verdict check above.
  const proposalRows = await getProposalsForBatch(batchId);
  if (proposalRows === null) return { kind: "unavailable" };

  const summary = summarizeProposals(groups, proposalRows);
  if (!summary.attempted) return { kind: "awaiting_processing" };

  return {
    kind: "ready",
    proposals: summary.proposals,
    missingMerchantKeys: summary.missingMerchantKeys,
    batchId,
    // From the batch already fetched above — no second read.
    fileCount: batch.files.length,
    uploadedAt: batch.uploadedAt,
    // Straight off the verdict already in hand — never a second derivation,
    // so this can never disagree with which family actually produced `proposals`.
    blockedFamilies: verdict.blocked,
  };
}
