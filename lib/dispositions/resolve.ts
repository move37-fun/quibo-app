import type { ExpenseCategoryId } from "@/config/expense-categories";
import type {
  CandidateLine,
  MerchantGroup,
  Proposal,
  ProposalOutcome,
} from "@/lib/expense-categorize/types";
import { dispositionKeys } from "@/lib/expense-form/scope";
import type { Disposition } from "./store";

export type LineSource = "suggested" | "bulk" | "line";

/**
 * Why one payment cannot be corrected on its own, or `null` when it can.
 *
 * ⛔ NOT DERIVED FROM THE PROPOSAL, AND THAT WAS THE FIRST VERSION'S DEFECT.
 * This used to be `outcome.kind === "proposed"`, which matches the BRANCH of
 * `applyAnswers` that reads dispositions but not the STATE. Four further cases
 * sit inside that branch and `continue` before the lines are ever consulted: an
 * unattributed motor group, a mileage-lock refusal, a group the customer
 * DECLINED, and a use-of-home refusal. For each of those the ledger offered
 * "Change this", the route accepted, and a row was written that nothing read.
 *
 * So the real answer comes from `applyAnswers` itself, as
 * `AppliedAnswers.lineEditableMerchantKeys` — built at the exact points its own
 * guards fall through, which is why it cannot drift from them. This function
 * only turns that set into the reason a customer is shown.
 *
 * `"not_classified"` and `"decided_as_a_whole"` are deliberately separate: a
 * merchant we have never classified is a different fact from one whose claim is
 * decided group-wide, and telling a subbie the second when the first is true
 * would send them looking for an answer they have not been asked for.
 */
export type NotEditableReason = "not_classified" | "decided_as_a_whole";

/**
 * ⛔ THE ONE CALL SHARED BY BOTH ENDS. `buildLedger` uses it to decide whether
 * to offer the control and what to say instead; `POST /api/dashboard/
 * dispositions` uses it to 409 the same lines. A UI-only decline would still
 * let a direct POST mint the unread row, and a route-only refusal would leave a
 * dead button, so neither alone is sufficient.
 */
export function notEditableReasonFor(
  outcome: ProposalOutcome | null,
  lineEditableMerchantKeys: ReadonlySet<string>,
  merchantKey: string,
): NotEditableReason | null {
  // No proposal at all: this merchant has never been classified, so
  // `applyAnswers` never visits it and there is nothing for a per-line decision
  // to attach to. `outcome` is taken (rather than a bare boolean) purely so
  // this case can be told apart from the others and named honestly.
  if (outcome === null) return "not_classified";
  return lineEditableMerchantKeys.has(merchantKey)
    ? null
    : "decided_as_a_whole";
}

export interface ResolvedLine {
  lineKey: string;
  line: CandidateLine;
  category: ExpenseCategoryId | null;
  workUsePercent: number;
  source: LineSource;
  decided: boolean;
}

/**
 * What each line in a group currently says, and on whose authority.
 *
 * ⚠️ THREE SOURCES, TWO OF WHICH ARE STORED. "suggested" is the case where
 * there is NO disposition row and the display falls back to the group's
 * proposal. Do not read it as a stored value and do not add an 'ai' row to make
 * the three symmetrical: a row exists if and only if the customer decided, and
 * that is what makes "only a line with a row reaches a return" structural.
 *
 * `decided` is the field a claim builder reads. `source` is the field the
 * ledger renders. They are not the same question: `decided` is false for
 * exactly the "suggested" lines, but a caller asking "does this reach a return"
 * should not have to know which string values mean yes.
 */
export function resolveGroupLines(
  group: MerchantGroup,
  proposal: Proposal,
  dispositions: ReadonlyMap<string, Disposition>,
): readonly ResolvedLine[] {
  const keys = dispositionKeys(group.lines);
  // The proposed category, or null when the classifier declined (`unplaceable`)
  // or called it personal. A declined proposal resolves to null and `decided`
  // false, which is "we cannot say and nor have you" — outstanding, not excluded.
  const proposed =
    proposal.outcome.kind === "proposed" ? proposal.outcome.category : null;

  return group.lines.map((line, i) => {
    const lineKey = keys[i];
    const stored = dispositions.get(lineKey);
    if (!stored) {
      return {
        lineKey,
        line,
        category: proposed,
        workUsePercent: 100,
        source: "suggested" as const,
        decided: false,
      };
    }
    return {
      lineKey,
      line,
      category: stored.category,
      workUsePercent: stored.workUsePercent,
      source: stored.decidedBy,
      decided: true,
    };
  });
}
