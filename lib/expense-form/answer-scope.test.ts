/**
 * Direct cover for `splitByScope`, which held the branch's central invariant on
 * transitive coverage alone: every test that exercised it went through
 * `buildExpenseForm` or a page, so a regression in the filter itself could only
 * be caught by whichever surface happened to notice.
 *
 * Each case here is a rule stated in `answer-scope.ts`'s own doc, so a change
 * to the rule has to change a test that names it.
 */
import { describe, expect, it } from "vitest";
import type { ExpenseCategoryId } from "@/config/expense-categories";
import { TAX_YEAR } from "@/config/tax-rates";
import { asProposal, type Proposal } from "@/lib/expense-categorize/types";
import type { Answer } from "@/lib/live-questions/types";
import {
  type CaseFigureInput,
  caseFigureFrom,
} from "@/lib/recompute/case-figures";
import { splitByScope } from "./answer-scope";
import { lineKeys, scopeDigest } from "./scope";

/** One merchant group with `lineCount` lines, all distinct. */
function groupOf(merchantKey: string, lineCount: number) {
  const lines = Array.from({ length: lineCount }, (_, i) => ({
    date: `2026-01-0${i + 1}`,
    description: `${merchantKey.toUpperCase()} ${i + 1}`,
    moneyOutPence: 1_000 * (i + 1),
  }));
  return {
    merchantKey,
    exampleDescription: lines[0].description,
    lines,
    totalPence: lines.reduce((sum, l) => sum + l.moneyOutPence, 0),
  };
}

function proposalOf(merchantKey: string, lineCount: number): Proposal {
  return asProposal({
    group: groupOf(merchantKey, lineCount),
    outcome: {
      kind: "proposed",
      category: "materials",
      confidence: "high",
      reason: "Builders' merchant.",
    },
  });
}

/** The digest a group's answers would carry if answered as it stands now. */
function currentDigest(proposal: Proposal): string {
  return scopeDigest(lineKeys(proposal.group.lines));
}

function confirmBatch(merchantKey: string): Answer {
  return {
    questionId: `confirm_batch:${merchantKey}`,
    kind: "confirm_batch",
    accepted: true,
    category: "materials",
  };
}

function workAmount(merchantKey: string, workPence: number): Answer {
  return {
    questionId: `group_work_amount:${merchantKey}`,
    kind: "group_work_amount",
    merchantKey,
    workPence,
  };
}

/** A customer's correction of a deny-list match, rescuing it into `category`. */
function denyListCorrection(
  merchantKey: string,
  category: ExpenseCategoryId,
): Answer {
  return {
    questionId: `deny_list_correction:${merchantKey}`,
    kind: "deny_list_correction",
    category,
  };
}

const TURNOVER: Answer = {
  questionId: "turnover_declared",
  kind: "turnover_declared",
  turnoverPence: 4_200_000,
  cisDeductedPence: 840_000,
};

describe("splitByScope", () => {
  it("keeps an answer whose recorded scope still covers the group", () => {
    const proposal = proposalOf("screwfix", 2);
    const answer = confirmBatch("screwfix");

    const { inScope, stale } = splitByScope(
      [answer],
      [proposal],
      new Map([[answer.questionId, currentDigest(proposal)]]),
    );

    expect(inScope).toEqual([answer]);
    expect(stale.size).toBe(0);
  });

  it("drops an answer the group has outgrown, and reports what it said", () => {
    // Answered when the group held ONE line; a second statement has since
    // added another. Same question id throughout, which is exactly why the
    // "already answered?" check could not see this on its own.
    const asAnswered = proposalOf("screwfix", 1);
    const asItIsNow = proposalOf("screwfix", 2);
    const answer = confirmBatch("screwfix");

    const { inScope, stale } = splitByScope(
      [answer],
      [asItIsNow],
      new Map([[answer.questionId, currentDigest(asAnswered)]]),
    );

    expect(inScope).toEqual([]);
    expect(stale.get(answer.questionId)).toEqual(answer);
  });

  /**
   * ⚠️ The prefix that was missing until the whole-branch review.
   * `buildQuestions` asks a HIGH-confidence group under `confirm_batch:` and
   * every other one under `confirm_group:`, and high confidence is the majority
   * path — so a `confirm_group:`-only prefix list meant staleness could never
   * fire for exactly the groups it most applies to.
   */
  it.each([
    "confirm_batch",
    "confirm_group",
    "group_work_amount",
    "apportionment",
  ])("treats %s as group-scoped", (kind) => {
    const asAnswered = proposalOf("screwfix", 1);
    const asItIsNow = proposalOf("screwfix", 2);
    const questionId = `${kind}:screwfix`;

    const { inScope } = splitByScope(
      [{ ...confirmBatch("screwfix"), questionId }],
      [asItIsNow],
      new Map([[questionId, currentDigest(asAnswered)]]),
    );

    expect(inScope).toEqual([]);
  });

  /**
   * ⚠️ STALENESS IS DECIDED PER GROUP, NEVER PER QUESTION. Filtering the
   * amount alone while keeping the confirmation leaves
   * `priorAnswersForGroup` seeing `accepted: true` with no amount, which is
   * indistinguishable from "all of it" — so the card claims the group's FULL
   * total instead of the smaller figure the subbie actually declared. Every
   * figure involved is real, so it reconciles perfectly.
   */
  it("ages a group's confirmation and its declared amount out together", () => {
    const asAnswered = proposalOf("screwfix", 1);
    const asItIsNow = proposalOf("screwfix", 2);
    const confirm = confirmBatch("screwfix");
    const amount = workAmount("screwfix", 3_000);

    const { inScope, stale } = splitByScope(
      [confirm, amount],
      [asItIsNow],
      new Map([
        // Only the AMOUNT's scope is out of date. The confirmation's is
        // current, and on its own would survive.
        [confirm.questionId, currentDigest(asItIsNow)],
        [amount.questionId, currentDigest(asAnswered)],
      ]),
    );

    expect(inScope).toEqual([]);
    expect([...stale.keys()].sort()).toEqual(
      [confirm.questionId, amount.questionId].sort(),
    );
  });

  it("ages one group out without touching another", () => {
    const screwfixNow = proposalOf("screwfix", 2);
    const arcoNow = proposalOf("arco", 2);
    const screwfix = confirmBatch("screwfix");
    const arco = confirmBatch("arco");

    const { inScope, stale } = splitByScope(
      [screwfix, arco],
      [screwfixNow, arcoNow],
      new Map([
        [screwfix.questionId, currentDigest(proposalOf("screwfix", 1))],
        [arco.questionId, currentDigest(arcoNow)],
      ]),
    );

    expect(inScope).toEqual([arco]);
    expect([...stale.keys()]).toEqual([screwfix.questionId]);
  });

  /**
   * A case-level answer has no group to go stale against. Turnover, disposal,
   * use of home, the vehicle roster and `vehicle_private_use` must pass
   * through untouched — filtering one would re-ask a question no upload can
   * invalidate.
   */
  it("never filters an answer that is not group-scoped", () => {
    const proposal = proposalOf("screwfix", 2);

    const { inScope, stale } = splitByScope(
      [TURNOVER],
      [proposal],
      // A stale digest recorded against it, which must be ignored rather than
      // obeyed: the id is not group-scoped, so it is not a group's answer.
      new Map([[TURNOVER.questionId, scopeDigest(["something-else"])]]),
    );

    expect(inScope).toEqual([TURNOVER]);
    expect(stale.size).toBe(0);
  });

  /**
   * ⚠️ NULL MEANS RE-ASK. A recorded `null` is the "answer predates the scope
   * columns" case — and `live_question_answers` is append-only, so a backfill
   * is impossible by design and null is the only possible value for every row
   * written before the migration. Assuming an unknown scope still applies is
   * the silent widening this whole mechanism exists to prevent; re-asking is
   * friction.
   */
  it("re-asks an answer whose recorded scope is null", () => {
    const proposal = proposalOf("screwfix", 2);
    const answer = confirmBatch("screwfix");

    const { inScope, stale } = splitByScope(
      [answer],
      [proposal],
      new Map([[answer.questionId, null]]),
    );

    expect(inScope).toEqual([]);
    expect(stale.get(answer.questionId)).toEqual(answer);
  });

  /**
   * Missing from the map is NOT the same as recorded null. No entry means "no
   * scope information available for that answer", which contributes nothing
   * toward its group's staleness — the pre-existing behaviour, and the
   * direction that cannot widen a claim on its own.
   */
  it("keeps an answer with no entry in the scope map", () => {
    const proposal = proposalOf("screwfix", 2);
    const answer = confirmBatch("screwfix");

    const { inScope, stale } = splitByScope([answer], [proposal], new Map());

    expect(inScope).toEqual([answer]);
    expect(stale.size).toBe(0);
  });

  /**
   * An UNDEFINED map is the failed-read signal, and it means "we cannot tell",
   * so nothing is filtered. The surfaces that must not proceed on that refuse
   * upstream instead — `app/dashboard/page.tsx` renders its error card and the
   * authorise route 409s — rather than relying on this function to decide.
   */
  it("filters nothing when the scope map is undefined", () => {
    const proposal = proposalOf("screwfix", 2);
    const answer = confirmBatch("screwfix");

    const { inScope, stale } = splitByScope([answer], [proposal], undefined);

    expect(inScope).toEqual([answer]);
    expect(stale.size).toBe(0);
  });

  /**
   * A group no longer in the proposals has nothing to compare against, so it
   * cannot be judged stale. Note the proposals list is built from EVERY
   * proposal, not only the proposed ones, so an excluded group still has a
   * real scope — this branch is for a merchant that has genuinely gone.
   */
  it("keeps an answer for a group the proposals no longer contain", () => {
    const answer = confirmBatch("screwfix");

    const { inScope, stale } = splitByScope(
      [answer],
      [proposalOf("arco", 2)],
      new Map([[answer.questionId, scopeDigest(["long-gone-transaction"])]]),
    );

    expect(inScope).toEqual([answer]);
    expect(stale.size).toBe(0);
  });

  it("preserves the original answer order in inScope", () => {
    const proposal = proposalOf("screwfix", 2);
    const confirm = confirmBatch("screwfix");
    const amount = workAmount("screwfix", 3_000);
    const current = currentDigest(proposal);

    const { inScope } = splitByScope(
      [TURNOVER, amount, confirm],
      [proposal],
      new Map([
        [confirm.questionId, current],
        [amount.questionId, current],
      ]),
    );

    expect(inScope).toEqual([TURNOVER, amount, confirm]);
  });

  // Task 7: `deny_list_correction:` joined the prefix list alongside
  // `confirm_batch:`/`confirm_group:`/`group_work_amount:`/`apportionment:` —
  // a merchant-keyed category answer, so it ages out the same way once its
  // group has widened. `personal_spend:` deliberately does NOT (see the
  // constant's own doc), so this is a case the prefix list must catch and not
  // one it happens to.
  it("ages out a deny-list correction when its group has since widened", () => {
    const asAnswered = proposalOf("travis perkins", 1);
    const asItIsNow = proposalOf("travis perkins", 2);
    const correction = denyListCorrection("travis perkins", "materials");

    const { inScope, stale } = splitByScope(
      [correction],
      [asItIsNow],
      new Map([[correction.questionId, currentDigest(asAnswered)]]),
    );

    expect(inScope).toHaveLength(0);
    expect(stale.get(correction.questionId)).toBe(correction);
  });
});

/**
 * The brand, which is the only part of this module that cannot be asserted at
 * runtime. `caseFigureFrom` receives ONE answer list and so has no way to tell
 * which of the two it was handed, which is precisely why the guarantee has to
 * live in the type rather than in a field name plus review.
 *
 * ⚠️ The load-bearing assertion here is the `@ts-expect-error`, and it is
 * self-policing: take the brand off `CaseFigureInput.scopedAnswers` and the
 * directive becomes unused, which is itself an error under `tsc --noEmit`. The
 * test above it is the positive control, without which the directive could be
 * satisfied by a misspelt field name and would prove nothing.
 */
describe("the ScopedAnswerList brand", () => {
  const BRAND_PROPOSAL = proposalOf("screwfix", 2);

  const BASE_FIGURE_INPUT = {
    proposals: [BRAND_PROPOSAL],
    locks: [],
    knownVehicles: [],
    taxYear: TAX_YEAR,
    region: "rest_of_uk",
    // This suite is about the scoped-answers brand, not per-line decisions:
    // an empty map is exactly today's group-level figure.
    dispositions: new Map(),
  } satisfies Omit<CaseFigureInput, "scopedAnswers">;

  it("accepts splitByScope's output where the figure is computed", () => {
    const answer = confirmBatch("screwfix");
    const { inScope } = splitByScope(
      [answer],
      [BRAND_PROPOSAL],
      new Map([[answer.questionId, currentDigest(BRAND_PROPOSAL)]]),
    );

    const out = caseFigureFrom({
      ...BASE_FIGURE_INPUT,
      scopedAnswers: inScope,
    });

    // Turnover and the rest are unanswered, so there is no figure yet. The
    // runtime assertion only proves the branded call really ran; the type-level
    // half is what this block exists for.
    expect(out.kind).toBe("outstanding");
  });

  it("rejects an unbranded list at the type level", () => {
    const raw: readonly Answer[] = [confirmBatch("screwfix")];

    // @ts-expect-error a raw answer list is not a ScopedAnswerList
    caseFigureFrom({ ...BASE_FIGURE_INPUT, scopedAnswers: raw });
  });
});
