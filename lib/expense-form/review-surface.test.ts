// lib/expense-form/review-surface.test.ts
import { describe, expect, it } from "vitest";
import { asProposal } from "@/lib/expense-categorize/types";
import { questionId } from "@/lib/live-questions/types";
import { deriveReviewSurface, reachableQuestionIds } from "./review-surface";

const TAX_YEAR = "2025-26";

/**
 * A merchant the classifier read as the customer's own household spending.
 * `confidence` and `reason` are both REQUIRED on a `personal` outcome
 * (`ProposalOutcome`, lib/expense-categorize/types.ts) — a fixture without
 * them does not typecheck.
 */
const personalProposal = asProposal({
  group: {
    merchantKey: "tesco",
    exampleDescription: "TESCO",
    lines: [],
    totalPence: 40_00,
  },
  outcome: {
    kind: "personal",
    confidence: "high",
    reason: "Looks like household spending.",
  },
});

function surface() {
  return deriveReviewSurface({
    proposals: [personalProposal],
    answers: [],
    answerScopes: new Map(),
    locks: [],
    knownVehicles: [],
    taxYear: TAX_YEAR,
  });
}

/**
 * §3.3 of the design: giving an excluded card a real field must take that
 * question OUT of the runner's remainder. Before the excluded cards carried
 * fields, `personal_spend:<key>` was reachable from no card at all, so it fell
 * through to `runnerQuestions` — and once the card gained the field, the same
 * merchant would have been asked twice on one page (once on its card, once in
 * the runner below) had the remainder been a hand-kept list of kinds rather
 * than a walk over the cards' own field ids.
 */
describe("the runner's remainder shrinks as the cards grow", () => {
  it("puts personal_spend in the reachable set once the card asks it", () => {
    expect(reachableQuestionIds(surface().expenseForm)).toContain(
      questionId("personal_spend", "tesco"),
    );
  });

  it("stops handing personal_spend to the runner once a card asks it", () => {
    const { questions, runnerQuestions } = surface();
    const id = questionId("personal_spend", "tesco");

    // THE HALF THAT STOPS THIS PASSING VACUOUSLY: the question really is
    // outstanding — `buildQuestions` asks it — so its absence from the
    // remainder below is the filter working, not an empty question set.
    expect(questions.map((q) => q.id)).toContain(id);
    expect(runnerQuestions.map((q) => q.id)).not.toContain(id);
  });
});
