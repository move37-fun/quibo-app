/**
 * Rich's four statuses (rules doc §6), derived from what `applyAnswers` already
 * returns plus the one thing it has no bucket for.
 *
 * `applyAnswers` gives three: confirmed, excluded, outstanding. The missing
 * fourth is NEEDS REVIEW — answered, nothing left to ask, and still withheld.
 * Rich shows the possible amount for it SEPARATELY rather than hiding it,
 * which is why the type carries `possiblePence` beside `claimablePence`.
 *
 * ⚠️ NO PRODUCTION CALLER SUPPLIES `reviewReasons` TODAY, AND THAT IS THE
 * CORRECT STATE — not an unfinished wiring job. This doc used to name three
 * causes; each was checked and each is already told, truthfully, somewhere
 * else:
 *
 *  - A METHOD-LOCK CONFLICT never settles onto a card. `buildQuestions` asks
 *    `motor_method` every year regardless of the lock (the locked method is
 *    STATED rather than offered), and a contradicting answer is refused at the
 *    write with `409 method_locked`. So the card is `needs_answer` while the
 *    method is unanswered, which is exactly what the subbie can act on.
 *  - `financeTypeAllowsAllowance` RETURNING "review" holds a car's capital
 *    allowance, which is SA103S box 24.1/25 — not box 20, which is what a card
 *    totals. `lib/recompute/capital-allowance.ts` withholds it under
 *    `capital_allowance_finance_type_for_review`, and
 *    `CAPITAL_ALLOWANCE_WITHHELD_TEXT` gives it its own customer wording on the
 *    authorisation summary. Marking the card `needs_review` for it would
 *    attribute a box-25 hold to the box-20 figure.
 *  - A `not_sure` ON A DEPENDENT FIELD saves nothing at all
 *    (`choiceAnswerDraft`, components/dashboard/ExpenseCardView.tsx), so the
 *    question stays outstanding and the card stays `needs_answer` — again, the
 *    state the subbie can act on.
 *
 * The status stays in `CardStatus` because it is one of Rich's four and
 * `heldTotalPence` already sums it, and `cardStatusFor` still implements it —
 * so a future genuinely card-level hold has somewhere to land. What must NOT
 * happen is inventing a `reviewReasons` entry to make the label reachable:
 * that would move a hold onto the wrong figure.
 *
 * There is deliberately no test asserting the unreachability, because the only
 * honest one would be a source-level assertion about the two call sites — a
 * behavioural test would have to build the very case this doc says cannot
 * exist. The two call sites carry a pointer here instead, which is what a
 * future wirer will actually be reading.
 *
 * ⚠️ Only `ready_for_draft` reaches the draft total. Everything else is out —
 * and a card falling off the screen must never mean the cost was approved.
 */
import type { ExcludedGroup } from "@/lib/live-questions/apply";
import type { ConfirmedClaim, Question } from "@/lib/live-questions/types";
import type { Pence } from "@/lib/statement-parse/money";
import type { CardStatus } from "./types";

export interface StatusInput {
  /** Every group key this card covers — one, or several for a vehicle card. */
  merchantKeys: readonly string[];
  /** A vehicle card's vehicle id, else null. */
  vehicleId: string | null;
  /** The aggregate vehicle card also owns the case-level roster question. */
  ownsVehicleRoster?: boolean;
  outstanding: readonly Question[];
  confirmed: readonly ConfirmedClaim[];
  excluded: readonly ExcludedGroup[];
  /**
   * Causes of a hold that no outstanding question represents. Empty for almost
   * every card; supplied by the vehicle path, which is where the withheld
   * reasons live.
   */
  reviewReasons: readonly string[];
}

export interface StatusResult {
  status: CardStatus;
  claimablePence: Pence | null;
  possiblePence: Pence | null;
  /**
   * The ids of every outstanding question that TOUCHES this card — the exact
   * set `status` was derived from, handed back rather than re-derived.
   *
   * ⚠️ RETURNED SO `buildExpenseForm` CAN TELL "the subbie answers this here"
   * FROM "the runner below is asking it". `needs_answer` says only that
   * something is outstanding; it does not say the card carries a control for
   * it, and several kinds genuinely have none (`motor_method`,
   * `vehicle_attribution`, a rescued group's `apportionment`, a cash
   * withdrawal's own category question). A card badged "Needs your answer"
   * with nothing on it to answer reads as a broken card, so the card needs to
   * be able to say where the question actually is — see `ExpenseCard.askedBelow`.
   *
   * Empty for every status other than `needs_answer`, and empty for a
   * `needs_answer` card that reached that status through the fall-through
   * below (nothing asked, nothing claimed, nothing excluded).
   */
  outstandingQuestionIds: readonly string[];
}

/** Does this question belong to this card? */
function touchesCard(q: Question, input: StatusInput): boolean {
  if (q.kind === "vehicle_roster" && input.ownsVehicleRoster) return true;
  if ("group" in q && input.merchantKeys.includes(q.group.merchantKey)) {
    return true;
  }
  if (
    input.vehicleId !== null &&
    "vehicle" in q &&
    q.vehicle.id === input.vehicleId
  ) {
    return true;
  }
  return false;
}

export function cardStatusFor(input: StatusInput): StatusResult {
  const keys = new Set(input.merchantKeys);

  // An outstanding question wins over EVERYTHING, including an existing
  // claim — checked first, before `claims` below — because it is the one
  // state the SUBBIE can act on. This also covers a vehicle card: it
  // aggregates several merchant groups, so one group can be confirmed while
  // another still has a question open. Reporting that card ready_for_draft
  // would tell the subbie their van costs are settled while a question they
  // still have to answer sits unasked, and `claimablePence` would be a
  // partial figure presented as a complete one.
  const claims = input.confirmed.filter((c) =>
    keys.has(c.proposal.group.merchantKey),
  );
  const outstanding = input.outstanding.filter((q) => touchesCard(q, input));

  if (outstanding.length > 0) {
    return {
      status: "needs_answer",
      claimablePence: null,
      // Null unless a percentage or amount has already established a figure.
      // The vehicle path supplies one through `reviewReasons`' sibling call;
      // here there is nothing to quantify.
      possiblePence: null,
      outstandingQuestionIds: outstanding.map((q) => q.id),
    };
  }

  if (claims.length > 0) {
    return {
      status: "ready_for_draft",
      claimablePence: claims.reduce((sum, c) => sum + c.claimablePence, 0),
      possiblePence: null,
      outstandingQuestionIds: [],
    };
  }

  // TODO(needs_review): UNREACHABLE IN PRODUCTION TODAY — no caller supplies
  // `reviewReasons` — AND IT HAS NO PRESENTATION OF ITS OWN. Since that
  // screen began bucketing by category rather than by status, a `needs_review`
  // card renders inside its category like any other and its group trigger
  // counts it under "N answered", which would be a false statement about a
  // card WE are holding. `FORM_COPY.heldHeading` / `heldHelp` are kept,
  // unmounted, for whoever makes this reachable; they also owe that trigger a
  // third phrase. Grep `TODO(needs_review)` for the full set: here, both
  // comments in lib/expense-form/copy.ts, and the `statusSummary` that would
  // need that phrase in components/dashboard/CategoryCardGroup.tsx.
  if (input.reviewReasons.length > 0) {
    return {
      status: "needs_review",
      claimablePence: null,
      possiblePence: null,
      outstandingQuestionIds: [],
    };
  }

  const excluded = input.excluded.filter((e) => keys.has(e.group.merchantKey));
  if (excluded.length > 0) {
    return {
      status: "excluded",
      claimablePence: null,
      possiblePence: null,
      outstandingQuestionIds: [],
    };
  }

  // The one-van payment table starts entirely unticked. Once the vehicle
  // questions are answered there is no merchant question to confirm a zero;
  // leave the card visible as excluded until a payment is selected.
  if (input.ownsVehicleRoster && input.merchantKeys.length > 0) {
    return {
      status: "excluded",
      claimablePence: null,
      possiblePence: null,
      outstandingQuestionIds: [],
    };
  }

  // Nothing asked, nothing claimed, nothing excluded, nothing under review. The
  // group reached the form but produced no question — treat it as still needing
  // an answer rather than silently dropping it, since a card that vanishes is
  // indistinguishable from an approved one.
  return {
    status: "needs_answer",
    claimablePence: null,
    possiblePence: null,
    outstandingQuestionIds: [],
  };
}
