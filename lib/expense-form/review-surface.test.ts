// lib/expense-form/review-surface.test.ts
import { describe, expect, it } from "vitest";
import { asProposal } from "@/lib/expense-categorize/types";
import { questionId } from "@/lib/live-questions/types";
import { deriveReviewSurface, reachableQuestionIds } from "./review-surface";
import { statementSweepCards } from "./sweep";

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

/** Motor spend, so `buildQuestions` must have a vehicle named before it asks
 *  anything else. Nothing else about this fixture matters. */
const motorProposal = asProposal({
  group: {
    merchantKey: "shell",
    exampleDescription: "SHELL FILLING STATION",
    lines: [],
    totalPence: 1_272_00,
  },
  outcome: {
    kind: "proposed",
    category: "motor_and_fuel",
    confidence: "high",
    reason: "Fuel.",
  },
});

/**
 * ⛔ THE INVARIANT THE TOKEN QUESTIONS PAGE RESTS ON, AND THE ONE A SUBBIE
 * ACTUALLY HITS: an outstanding question must be reachable through EITHER the
 * runner's remainder or a card the page renders. Neither half is sufficient
 * alone, and the gap between them is not hypothetical — it shipped.
 *
 * Reported from staging on 21 Sep 2026 with a case fully parsed, reconciled
 * and categorised: the questions step showed only the "Anything else?" card
 * and the counter said one question was left. That one question was
 * `vehicle_roster`, which `buildQuestions` early-returns with (on its own,
 * suppressing every other question) whenever there is motor spend and no
 * vehicle named. `deriveReviewSurface` correctly dropped it from
 * `runnerQuestions` because the vehicle card carries a field for it — while
 * `askedBelowFrom` had stamped that same card `askedBelow`, which took it out
 * of `statementSweepCards`. Card and runner each deferred to the other and the
 * page rendered neither.
 */
describe("every outstanding question is reachable on screen", () => {
  function motorSurface() {
    return deriveReviewSurface({
      proposals: [motorProposal],
      answers: [],
      answerScopes: new Map(),
      locks: [],
      knownVehicles: [],
      taxYear: TAX_YEAR,
    });
  }

  it("offers the vehicle card when the roster gate is the only question left", () => {
    const { questions, runnerQuestions, expenseForm } = motorSurface();

    // The precondition, asserted rather than assumed: the roster question is
    // the whole outstanding set (the early return), and the runner does not
    // carry it. Without these two the sweep assertion below could pass for
    // reasons that have nothing to do with the defect.
    expect(questions.map((q) => q.id)).toEqual([questionId("vehicle_roster")]);
    expect(runnerQuestions).toHaveLength(0);

    // So the card holding it has to be offered. `statementSweepCards` is what
    // the page branches on, and it drops any card marked `askedBelow` — which
    // is exactly how this card disappeared.
    const sweep = statementSweepCards(expenseForm);
    expect(sweep.map((c) => c.id)).toContain("vehicle");
    expect(
      sweep.find((c) => c.id === "vehicle")?.fields.map((f) => f.questionId),
    ).toContain(questionId("vehicle_roster"));
  });

  it("still points a card elsewhere when it genuinely cannot answer the question", () => {
    const materials = asProposal({
      group: {
        merchantKey: "screwfix",
        exampleDescription: "SCREWFIX",
        lines: [],
        totalPence: 500_00,
      },
      outcome: {
        kind: "proposed",
        category: "materials",
        confidence: "high",
        reason: "Builders' merchant.",
      },
    });
    const { expenseForm } = deriveReviewSurface({
      proposals: [motorProposal, materials],
      answers: [],
      answerScopes: new Map(),
      locks: [],
      knownVehicles: [],
      taxYear: TAX_YEAR,
    });

    // The materials card's own question is withheld by the same early return
    // and nothing on it writes to `vehicle_roster`, so it keeps the pointer —
    // the behaviour the 11 Sep 2026 fix added, unchanged here.
    const card = expenseForm.cards.find((c) => c.id === "screwfix");
    expect(card?.status).toBe("needs_answer");
    expect(card?.askedBelow).toBe(true);
  });
});
