import type { CandidateLine } from "./types";

/**
 * Drop lines that are the same payment seen twice.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS EXISTS, AND WHY IT DEDUPES LINES RATHER THAN BATCHES
 * ---------------------------------------------------------------------------
 * `loadCaseProposals` merges every batch a lead has sent (16 Sep 2026), because
 * one submit posts ONE BATCH PER ACCOUNT and taking only the newest silently
 * dropped every account but the last. Merging reopens the opposite risk: a
 * subbie who re-sends a statement that already parsed would have its payments
 * counted twice, which OVERSTATES a refund — a worse failure than the
 * under-claim being fixed.
 *
 * The obvious guard, "one batch per account label", does not work here, for two
 * structural reasons rather than a statistical one. The label is OPTIONAL
 * (`AccountBlock`: "Which account? (optional)"), so keying on it would collapse
 * every unlabelled batch into one and reintroduce the original defect for
 * exactly the subbie who could not be bothered to name their accounts. And
 * `readBatch` selects `id, lead_id, uploaded_at, files` and does not select
 * `account_label` at all (lib/bank-statements/store.ts), so it is not reachable
 * from `loadCaseProposals` without widening that query.
 *
 * ⚠️ An earlier draft of this comment argued the label is "NULL on most real
 * batches". Nobody had checked, and a re-count on 16 Sep 2026 found both live
 * rows carrying one. The two reasons above need no such claim, which is why
 * they replaced it.
 *
 * So the identity is the PAYMENT: same date, same normalised narrative, same
 * pence. That targets the actual harm rather than a proxy for it, and needs no
 * column, no schema change and no label.
 *
 * ⚠️ IT FAILS TOWARDS UNDER-CLAIMING, DELIBERATELY. Two genuinely distinct
 * payments of the same amount, on the same day, at the same merchant, across
 * two different accounts collapse into one. That is a real loss and the right
 * direction: the subbie sees every payment behind a group before answering
 * (`GroupLines`), so an absence is visible and correctable, whereas a phantom
 * duplicate is invisible and lands on a return.
 *
 * FIRST OCCURRENCE WINS. The caller passes batches newest-first, so the
 * surviving copy points at the latest copy of the statement. Each source also
 * carries its own batch id; an older surviving line remains openable.
 *
 * ---------------------------------------------------------------------------
 * ⛔ THE ONE OVER-CLAIM THIS DOES NOT CATCH, NAMED RATHER THAN LEFT SILENT.
 * ---------------------------------------------------------------------------
 * The key includes the NARRATIVE, so it collapses the same statement sent twice
 * only while both exports transcribe it the same way. A subbie who re-uploads
 * the SAME PERIOD as a differently formatted export (a bank re-issues a PDF, or
 * a second parse run words a line differently) gets every payment in it counted
 * TWICE: expenses over-stated, refund over-stated, and it reconciles perfectly
 * on screen because each batch chains fine on its own.
 *
 * The newest-batch-only rule used to make that impossible by construction, and
 * merging gave it up. Nothing has replaced it: `assessBatchForGrouping` refuses
 * the same month twice WITHIN a batch, and no check spans batches.
 *
 * Widening the key is not the fix. Dropping the narrative (date + pence alone)
 * would collapse two genuinely distinct payments of the same amount on the same
 * day, which is a real under-claim on an ordinary case, to prevent an unusual
 * one. The fix, when it is wanted, is a cross-batch period-overlap check.
 *
 * ⚠️ AND THAT CHECK MUST READ THE PARSED STATEMENTS, NOT THE BATCH ROWS. An
 * earlier draft of this comment pointed at `bank_statement_uploads`'
 * `period_start` / `period_end`, noting only that `readBatch` does not select
 * them. Selecting them would not be enough: both are OPTIONAL and typed by the
 * customer, so they are empty for anyone who skipped the fields, and — since
 * 16 Sep 2026 — for every batch the "Add more" popover creates, which asks for
 * neither. `ParsedBankStatement` / `ParsedCardStatement` carry their own
 * `periodStart` / `periodEnd`, read off the document by the model, and
 * `missing_period` is a reconciliation failure — so any statement that reaches
 * grouping at all necessarily has them. That is the source to use.
 *
 * ⚠️ THE PER-FAMILY "ADD MORE" CONTROLS HAVE NOW SHIPPED (16 Sep 2026,
 * `AddMoreStatements`), which is what this warning was waiting for. They invite
 * a subbie to send more documents from the review step itself, so the
 * re-upload path is now routine rather than unusual and this risk scales with
 * it. It remains accepted, not closed.
 */
export function dedupeCandidateLines(
  lines: readonly CandidateLine[],
): readonly CandidateLine[] {
  const seen = new Set<string>();
  const out: CandidateLine[] = [];
  for (const line of lines) {
    // Whitespace and case only. NOT `normalizeNarrative`, which is the
    // MERCHANT key: it deliberately strips the trailing digits that
    // distinguish two different card terminals, so two unrelated payments of
    // the same amount on the same day would read as one.
    const narrative = line.description
      .trim()
      .replace(/\s+/g, " ")
      .toLowerCase();
    const key = `${line.date}|${narrative}|${line.moneyOutPence}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(line);
  }
  return out;
}
