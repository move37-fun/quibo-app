/**
 * THE ONE CONVERSION from a stored group-scoped `Answer` to the WORK-use
 * percentage stored in a question submission's line-decision entry.
 *
 * Extracted into its own module, rather than inlined in
 * `app/api/dashboard/answers/route.ts`, because Task 8's backfill needs the
 * IDENTICAL conversion for every historical answer already on file. A second,
 * hand-kept copy there is exactly how the two would drift — see
 * `GROUP_SCOPED_QUESTION_ID_PREFIXES`'s own doc for the same lesson already
 * learned once on the read side (`confirm_batch:` going missing from one of
 * two copies of that list).
 *
 * ⛔ THE INVERSION TRAP. `apportionment` stores PRIVATE use
 * (`answer.privateUsePercent` — see lib/expense-form/percent.ts's module doc:
 * "Rich asks work use; we store private", and specimen-fixture.ts states the
 * convention outright: "70% work => 30% private."). Copying that figure
 * across unchanged turns a 30%-private phone bill into a 30%-WORK one — a
 * wrong tax return that reconciles perfectly, under-claiming by 40 points
 * with every individual figure still real. So this function INVERTS it.
 *
 * `group_work_amount` is the opposite case: it is ALREADY a work amount, so
 * it must NOT be inverted. Its percentage is derived from the amount against
 * the group's own total (`workUseFromPence`) instead of touching
 * `privateUsePercent` at all.
 *
 * The other three group-scoped kinds (`confirm_batch`, `confirm_group`,
 * `deny_list_correction`) carry no percentage of their own — they decide
 * CATEGORY, not a share — so this function gives them the one convention that
 * keeps a disposition row meaningful on its own: fully work-use (100) when the
 * group is accepted/rescued into a category, and 0 when it is declined or left
 * out. A later `group_work_amount`/`apportionment` answer for the same group
 * always lands as a NEWER row (the table is append-only, latest wins), so this
 * default is never the last word once a subbie narrows it.
 */

import { workUseFromPence } from "@/lib/expense-form/percent";
import type { Answer } from "@/lib/live-questions/types";
import type { Pence } from "@/lib/statement-parse/money";

/**
 * The work-use percentage a group-scoped `answer` implies, given the group's
 * own total (needed only to turn a `group_work_amount` figure into a share).
 *
 * `groupTotalPence` is ignored by every kind except `group_work_amount`.
 */
export function workUsePercentFromAnswer(
  answer: Answer,
  groupTotalPence: Pence,
): number {
  if (answer.kind === "apportionment") {
    // PRIVATE use stored; invert to the WORK use the disposition column holds.
    return 100 - answer.privateUsePercent;
  }
  if (answer.kind === "group_work_amount") {
    // ALREADY a work amount — never inverted. Derived against THIS group's
    // total rather than touching `privateUsePercent` at all.
    //
    // `workUseFromPence` returns null only for a non-positive total or a part
    // outside [0, total] — neither reachable here, since `answerScope` already
    // refused a `workPence` above the card's own statement total before this
    // is ever called. Falling back to 0 (claims nothing) rather than
    // fabricating a figure keeps the safe direction if that assumption is
    // ever wrong.
    return workUseFromPence(answer.workPence, groupTotalPence) ?? 0;
  }
  if (
    (answer.kind === "confirm_batch" || answer.kind === "confirm_group") &&
    !answer.accepted
  ) {
    return 0;
  }
  if (answer.kind === "deny_list_correction" && answer.category === null) {
    return 0;
  }
  // confirm_batch/confirm_group accepted, or a deny_list_correction rescued
  // into a real category: the whole group is claimed as work until a later
  // group_work_amount/apportionment answer narrows it.
  return 100;
}
