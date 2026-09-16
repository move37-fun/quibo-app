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
 * surviving copy is the one whose `sourceFileIndex` still resolves against
 * `CaseProposals.batchId`.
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
