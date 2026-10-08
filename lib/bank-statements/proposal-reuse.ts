import type { MerchantGroup } from "@/lib/expense-categorize/types";
import { summarizeProposals } from "./proposal-status";
import type { ProposalRecord } from "./proposal-store";

// Source indexes shift when an earlier file is removed. Compare the actual
// payment multiset, retaining duplicate counts rather than only the total.
function paymentSignature(group: MerchantGroup): string {
  return JSON.stringify(
    group.lines
      .map((line) =>
        JSON.stringify([line.date, line.description, line.moneyOutPence]),
      )
      .sort(),
  );
}

/** IDs of valid latest proposals whose reconciled payments did not change. */
export function reusableProposalIds(
  previous: readonly MerchantGroup[],
  remaining: readonly MerchantGroup[],
  rows: readonly ProposalRecord[],
): string[] {
  const before = new Map(
    previous.map((group) => [group.merchantKey, paymentSignature(group)]),
  );
  const unchanged = remaining.filter(
    (group) => before.get(group.merchantKey) === paymentSignature(group),
  );
  const valid = new Set(
    summarizeProposals(unchanged, rows).proposals.map(
      (proposal) => proposal.group.merchantKey,
    ),
  );
  const latest = new Map<string, ProposalRecord>();
  for (const row of [...rows].sort(
    (a, b) =>
      a.proposedAt.localeCompare(b.proposedAt) || (a.seq ?? 0) - (b.seq ?? 0),
  ))
    latest.set(row.merchantKey, row);
  return unchanged.flatMap((group) => {
    const row = latest.get(group.merchantKey);
    return valid.has(group.merchantKey) && row?.id ? [row.id] : [];
  });
}
