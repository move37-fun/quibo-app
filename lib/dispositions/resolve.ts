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

/** A merchant correction replaces the old default on selected payments. */
export function categoryAfterMerchantCorrection(
  lineCategory: ExpenseCategoryId | null,
  proposedCategory: ExpenseCategoryId | null,
  correctedCategory: ExpenseCategoryId | null | undefined,
): ExpenseCategoryId | null {
  return correctedCategory !== undefined &&
    correctedCategory !== null &&
    proposedCategory !== null &&
    lineCategory === proposedCategory
    ? correctedCategory
    : lineCategory;
}

/**
 * Why one payment cannot be corrected on its own, or `null` when it can.
 *
 * ⛔ NOT DERIVED FROM THE PROPOSAL, AND THAT WAS THE FIRST VERSION'S DEFECT.
 * This used to be `outcome.kind === "proposed"`, which matches the BRANCH of
 * `applyAnswers` that reads dispositions but not the STATE. Four further cases
 * sit inside that branch and `continue` before the lines are ever consulted: an
 * unattributed motor group, a mileage-lock refusal, a group the customer
 * DECLINED, and a use-of-home refusal. For each of those the ledger offered
 * its correction controls, the route accepted, and a row was written that
 * nothing read.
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
 * The work-use share one line's claim ACTUALLY uses, given what its group's own
 * answers imply.
 *
 * ⛔ ONE DEFINITION, TWO READERS, AND THAT IS THE WHOLE POINT OF IT BEING HERE.
 * `reconcileGroupLines` (lib/live-questions/apply.ts) applies it to decide what
 * a line CLAIMS; `buildLedger` applies it to decide what the ledger SHOWS, and
 * therefore what a row's controls are seeded with. Those two used to
 * have separate answers, and the gap between them was a live over-claim rather
 * than a cosmetic mismatch:
 *
 *   An EE group of six £100 payments carries a 40%-private apportionment but no
 *   surviving rows for it (a re-parse changed every line key, or the fan-out
 *   failed and was swallowed, or the backfill skipped the lead). The claim path
 *   filled each undecided line with 60%. The ledger showed 100%. A subbie who
 *   opened ONE row and pressed Save WITHOUT CHANGING ANYTHING posted that
 *   invented 100 back as a `"line"` row — and a `"line"` row is deliberately
 *   EXEMPT from the cap below, because it is meant to be an explicit later
 *   statement by the customer. The claim became 5×£100×0.6 + £100×1.0 = £400
 *   against the group path's £360, from a gesture that changed nothing on
 *   screen and warned nobody.
 *
 * Seeding the control from this function is what makes "saving with no change
 * is a no-op" true rather than merely intended.
 *
 * `expected` is the share the group-level answers imply, or null when none of
 * them would have reduced the claim at all — in which case the line's own
 * figure governs and there is nothing to cap against.
 *
 * THREE RULES, AND THE ASYMMETRY BETWEEN THEM IS DELIBERATE:
 *  - `"suggested"` (no row at all) takes the group's own share, because the
 *    group answer is the only thing anyone has said about this payment.
 *  - `"bulk"` ABOVE the group's share is a stale fan-out and is capped down.
 *    BELOW it, it is honoured: the narrower statement cannot over-claim.
 *  - `"line"` is untouched in both directions. Capping it would silently
 *    UNDER-claim a subbie who said "this one payment was 90% for work" when the
 *    group answer said 70.
 */
export function reconciledWorkUsePercent(
  source: LineSource,
  workUsePercent: number,
  expected: number | null,
): number {
  if (source === "suggested") return expected ?? 100;
  // `source !== "line"` rather than `=== "bulk"`: a stored source can only be
  // one of those two here, and spelling it this way keeps a future third stored
  // authority capped by default rather than silently trusted.
  if (source !== "line" && expected !== null && workUsePercent > expected) {
    return expected;
  }
  return workUsePercent;
}

/**
 * What each line in a group currently says, and on whose authority.
 *
 * ⚠️ THREE SOURCES, TWO OF WHICH ARE STORED. "suggested" is the case where
 * there is NO disposition row and the display falls back to the group's
 * proposal. Do not read it as a stored value and do not add an 'ai' row to make
 * the three symmetrical: a row exists if and only if the CUSTOMER decided, which
 * is what keeps the AI out of this table entirely.
 *
 * ⛔ BUT NOT "ONLY A LINE WITH A ROW REACHES A RETURN" — that sentence used to
 * end this paragraph and it is FALSE. `reconcileGroupLines`
 * (lib/live-questions/apply.ts) makes an undecided line INHERIT its group's own
 * answer, deliberately: dropping it would make a payment added to an
 * already-answered merchant by a later upload vanish from the claim, a silent
 * under-claim. What a row gives a line is AUTHORITY — it outranks the group
 * answer it departs from — not presence on the return. The migration header and
 * lib/dispositions/store.ts carry the same correction; this was the last live
 * copy of the old wording.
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
