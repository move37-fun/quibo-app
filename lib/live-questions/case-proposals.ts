/**
 * Join a lead's newest bank-statement batch into the proposals that become
 * the customer-facing questions (the live-questions step, above this module,
 * turns a `Proposal[]` plus the customer's answers into outstanding questions).
 *
 * Kept out of the page (Task 8 builds that) so this join is unit-testable
 * without rendering anything — it is pure orchestration over already-tested
 * pieces: the bank-statement store, the parsed-file and proposal summarisers,
 * and the merchant grouper. Mirrors the shape of the categorise route's own
 * step ordering (app/api/admin/bank-statements/[batchId]/categorise/route.ts),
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
 * 3. Reconciliation is RE-DERIVED through `summariseParsedFiles`, never
 *    trusted off a stored `outcome` column — the `Reconciled<T>` brand
 *    cannot survive jsonb. An unreconciled OR INCOMPLETE batch returns
 *    `none`, never a partial set of proposals: a partial set is an expenses
 *    total quietly missing months. "Incomplete" is checked against the
 *    batch's own file list (`getBatch`), not just the files a parse attempt
 *    happens to have a row for — a file nobody has parsed yet has no row at
 *    all, and judging completeness from rows alone would miss exactly that
 *    file and silently group only the others. And it is NOT the whole rule:
 *    the batch must also CHAIN, which is why the verdict comes from the
 *    shared `assessBatchForGrouping` rather than an `every(reconciled)` here
 *    — see its own doc for the missing-month and double-count cases that
 *    pass per-file reconciliation while misstating a year of spend.
 * 4. No batch, or a batch nobody has categorised yet, is `none` — both are
 *    honestly "nothing to ask about yet", the same empty state the page
 *    already renders today.
 *
 * `categorise_proposals.tax_year` is deliberately NOT filtered on here, even
 * though the write path refuses a lead with no year (409
 * `lead_missing_tax_year`). The column records which year a proposal was made
 * FOR, and the batch id it is joined on already scopes the read to one upload —
 * a batch belongs to exactly one year's worth of statements, so filtering by
 * year could only ever drop rows, never disambiguate them. If a case ever
 * spans years, the batch is the unit that splits, not this query.
 */

import {
  assessBatchForGrouping,
  summariseParsedFiles,
} from "@/lib/bank-statements/parsed-status";
import { getParsedStatementsForBatch } from "@/lib/bank-statements/parsed-store";
import { summariseProposals } from "@/lib/bank-statements/proposal-status";
import { getProposalsForBatch } from "@/lib/bank-statements/proposal-store";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { groupMoneyOut } from "@/lib/expense-categorise/merchant";
import type { Proposal } from "@/lib/expense-categorise/types";

export type CaseProposals =
  | {
      kind: "ready";
      proposals: readonly Proposal[];
      missingMerchantKeys: readonly string[];
    }
  | { kind: "none" }
  | { kind: "unavailable" };

/**
 * Load the proposals for a lead's most recent bank-statement batch.
 *
 * Returns `unavailable` on any read failure (never `none`); `none` when
 * there is genuinely nothing to ask about yet — no batch, a batch that is
 * unreconciled or still incomplete, a batch with no money-out lines, or a
 * batch nobody has run categorise on yet; `ready` with the regrouped,
 * re-branded proposals otherwise.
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
  // just the ones a row happens to exist for — and require the batch to
  // CHAIN, not merely to have every file reconcile individually. Both live in
  // `assessBatchForGrouping`, shared with the admin categorise route and
  // `categoriseDisabledReason`. A batch with a hole (or the same month twice)
  // is `none`: showing a customer merchant totals derived from it would ask
  // them to confirm spend that is understated or double-counted, and nothing
  // on the screen would look wrong.
  const filePaths = batch.files.map((file) => file.path ?? null);
  const statuses = summariseParsedFiles(filePaths, parsedRows);
  const verdict = assessBatchForGrouping(statuses);
  if (verdict.kind !== "ready") return { kind: "none" };

  const groups = groupMoneyOut(verdict.statements);
  if (groups.length === 0) return { kind: "none" };

  // Rule 4: a fully-reconciled batch nobody has categorised yet is
  // "nothing to ask about yet", not an outage.
  const proposalRows = await getProposalsForBatch(batchId);
  if (proposalRows === null) return { kind: "unavailable" };

  const summary = summariseProposals(groups, proposalRows);
  if (!summary.attempted) return { kind: "none" };

  return {
    kind: "ready",
    proposals: summary.proposals,
    missingMerchantKeys: summary.missingMerchantKeys,
  };
}
