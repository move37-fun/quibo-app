/**
 * Rich's four statuses (rules doc §6), derived from what `applyAnswers` already
 * returns plus the one thing it has no bucket for.
 *
 * `applyAnswers` gives three: confirmed, excluded, outstanding. The missing
 * fourth is NEEDS REVIEW — answered, nothing left to ask, and still withheld
 * (a method-lock conflict, `financeTypeAllowsAllowance` returning "review", or
 * a `not_sure` on a field the claim depends on). Rich shows the possible amount
 * for it SEPARATELY rather than hiding it, which is why the type carries
 * `possiblePence` beside `claimablePence`.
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
}

/** Does this question belong to this card? */
function touchesCard(q: Question, input: StatusInput): boolean {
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
    };
  }

  if (claims.length > 0) {
    return {
      status: "ready_for_draft",
      claimablePence: claims.reduce((sum, c) => sum + c.claimablePence, 0),
      possiblePence: null,
    };
  }

  if (input.reviewReasons.length > 0) {
    return {
      status: "needs_review",
      claimablePence: null,
      possiblePence: null,
    };
  }

  const excluded = input.excluded.filter((e) => keys.has(e.group.merchantKey));
  if (excluded.length > 0) {
    return { status: "excluded", claimablePence: null, possiblePence: null };
  }

  // Nothing asked, nothing claimed, nothing excluded, nothing under review. The
  // group reached the form but produced no question — treat it as still needing
  // an answer rather than silently dropping it, since a card that vanishes is
  // indistinguishable from an approved one.
  return { status: "needs_answer", claimablePence: null, possiblePence: null };
}
