/**
 * Where a customer goes next — derived from what we hold, in ONE place.
 *
 * WHY THIS EXISTS. Every link into the back half of the journey used to live in
 * a branch of a component that only sometimes rendered, and one of them lived in
 * transient client state. The results:
 *
 *   - `CaseOverview`'s "All done" branch rendered no link at all, while the
 *     estimate, the card form and the authorise button all live BEHIND
 *     /dashboard/questions in its `questions.length === 0` branch. So a
 *     customer who answered their last question and then reloaded /dashboard
 *     could never reach their own figure again.
 *   - /dashboard/return's only link was gated on `AuthorizationFlow`'s
 *     in-memory `state === "done"`. Authorise, close the tab, and the prepared
 *     return was unreachable.
 *
 * Both are the same bug: the next step was a property of how you ARRIVED rather
 * than of the case. Deriving it from artefacts means a reload, a bookmark and a
 * fresh sign-in all land on the same place — the same reasoning as
 * `positionFromArtifacts` in lib/journey/stations.ts, and as the admin funnel
 * counting recorded artefacts instead of relying on manually assigned state.
 *
 * PURE. No network, no clock, no session — the page resolves the facts and this
 * decides what they mean.
 */

export type CaseNextStep =
  /** Nothing categorised yet and nothing to answer. There IS no next step. */
  | { kind: "awaiting_categorisation" }
  /** Questions are waiting. */
  | { kind: "answer_questions"; outstandingCount: number }
  /**
   * Everything is answered but the figure has not been authorised. The estimate
   * and the authorise button live on the questions page, which is why this
   * points there rather than reading as a dead end.
   */
  | { kind: "check_and_authorise" }
  /**
   * Already authorised. Points at the prepared return when the paper-post flow
   * is lit, and otherwise says so without offering a link into a dark route.
   */
  | { kind: "authorised"; preparedReturnHref: string | null };

export interface CaseFacts {
  /** Questions still needing an answer. */
  outstandingCount: number;
  /**
   * How many proposals exist for this case.
   *
   * ZERO MEANS "NOTHING CATEGORISED YET", never "everything is answered" — the
   * distinction `CaseOverview` already turns on. Collapsing them would tell a
   * subbie their return is complete before we have read their statements.
   */
  proposalCount: number;
  /** Whether this case already carries an authorisation. */
  authorized: boolean;
  /** `/dashboard/return?case=…`, or null when PAPER_POST_FLOW_ENABLED is off. */
  preparedReturnHref: string | null;
}

/**
 * AUTHORISED IS CHECKED FIRST, deliberately. An authorised case whose questions
 * were later re-opened (a second-check flag routes claims back into the flow)
 * would otherwise be sent to answer them again with no mention of the return it
 * already has — and that return is the thing the customer is waiting for.
 */
export function caseNextStep(facts: CaseFacts): CaseNextStep {
  if (facts.authorized) {
    return {
      kind: "authorised",
      preparedReturnHref: facts.preparedReturnHref,
    };
  }
  if (facts.outstandingCount > 0) {
    return {
      kind: "answer_questions",
      outstandingCount: facts.outstandingCount,
    };
  }
  // Nothing outstanding AND nothing categorised: the unconditional questions are
  // answered but we have not started reading. Not "all done".
  if (facts.proposalCount === 0) return { kind: "awaiting_categorisation" };
  return { kind: "check_and_authorise" };
}

/** The link for a step, or null when there is genuinely nowhere to go. */
export function nextStepHref(
  step: CaseNextStep,
  leadId: string,
): string | null {
  const questions = `/dashboard/questions?case=${encodeURIComponent(leadId)}`;
  switch (step.kind) {
    case "awaiting_categorisation":
      return null;
    case "answer_questions":
    case "check_and_authorise":
      // BOTH point at the question runner: its `questions.length === 0` branch
      // is where the estimate, the card form and the authorise button render.
      return questions;
    case "authorised":
      return step.preparedReturnHref;
  }
}
