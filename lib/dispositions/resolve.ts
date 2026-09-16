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
 * Whether a group's CLAIM would actually read a per-line decision.
 *
 * ⛔ THE ONE PREDICATE, SHARED BY THE LEDGER AND THE WRITE ROUTE, and that
 * sharing is the whole point. Only `applyAnswers`' `proposed` branch consults
 * dispositions: a rescued group (`personal` put back into a category) and an
 * unplaceable one (`place_unknown`, `cash_withdrawal`) are claimed group-wide
 * through `claimRescuedGroup`, which never looks at a line. A per-line edit
 * inside one of those would be stored and read by nothing, so the subbie would
 * click, the row would change, and no figure would move.
 *
 * So the ledger DECLINES to offer the control on such a group and says why, and
 * `POST /api/dashboard/dispositions` refuses the same lines with a 409 — a
 * control that silently does nothing is worse than no control, and a UI-only
 * decline would still let a direct POST mint the unread row.
 *
 * ⚠️ WIDEN THIS ONLY BY WIDENING THE READ PATH FIRST. The day `applyAnswers`
 * honours lines inside a rescued group, this predicate is where that becomes
 * visible to the customer; loosening it beforehand reintroduces exactly the
 * dead control it exists to prevent.
 */
export function isLineEditable(outcome: ProposalOutcome): boolean {
  return outcome.kind === "proposed";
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
