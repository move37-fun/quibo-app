import type { ExpenseCategoryId } from "@/config/expense-categories";
import type {
  CandidateLine,
  MerchantGroup,
  Proposal,
} from "@/lib/expense-categorize/types";
import { dispositionKeys } from "@/lib/expense-form/scope";
import type { Disposition } from "./store";

export type LineSource = "suggested" | "bulk" | "line";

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
