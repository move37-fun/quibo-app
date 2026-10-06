// lib/expense-form/review-surface.test.ts
import { describe, expect, it } from "vitest";
import { asProposal } from "@/lib/expense-categorize/types";
import { questionId } from "@/lib/live-questions/types";
import {
  deriveReviewSurface,
  reachableQuestionIds,
  splitVanRunnerQuestions,
} from "./review-surface";
import { SPECIMEN_VAN, specimenAnswers } from "./specimen-fixture";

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

const cashProposal = asProposal({
  group: {
    merchantKey: "atm withdrawal",
    exampleDescription: "ATM WITHDRAWAL",
    lines: [],
    totalPence: 5_000,
  },
  outcome: { kind: "unplaceable", reason: "Cash withdrawal." },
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

  it("offers cash-withdrawal categorisation on its card without repeating it below", () => {
    const { questions, runnerQuestions, expenseForm } = deriveReviewSurface({
      proposals: [cashProposal],
      answers: [],
      answerScopes: new Map(),
      locks: [],
      knownVehicles: [],
      taxYear: TAX_YEAR,
    });
    const id = questionId("cash_withdrawal", "atm withdrawal");
    expect(questions.map((question) => question.id)).toContain(id);
    expect(runnerQuestions.map((question) => question.id)).not.toContain(id);
    expect(
      expenseForm.cards.find((card) => card.id === "atm withdrawal"),
    ).toMatchObject({
      askedBelow: false,
      fields: [{ control: "cash_withdrawal", questionId: id }],
    });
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

it("does not point a cash card below when its question is delayed by vehicle setup", () => {
  const { questions, expenseForm } = deriveReviewSurface({
    proposals: [motorProposal, cashProposal],
    answers: [],
    answerScopes: new Map(),
    locks: [],
    knownVehicles: [],
    taxYear: TAX_YEAR,
  });
  expect(questions.map((question) => question.id)).toEqual([
    questionId("vehicle_roster"),
  ]);
  expect(
    expenseForm.cards.find((card) => card.id === "atm withdrawal"),
  ).toMatchObject({
    status: "needs_answer",
    askedBelow: false,
    fields: [{ control: "cash_withdrawal" }],
  });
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

    // The single-page review always mounts the vehicle card, including when
    // the older sweep filter leaves it out of its separate sequence.
    expect(expenseForm.cards.map((c) => c.id)).toContain("vehicle");
    expect(
      expenseForm.cards
        .find((c) => c.id === "vehicle")
        ?.fields.map((f) => f.questionId),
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

it("routes a van's remaining questions into Van costs and leaves return questions below", () => {
  const review = deriveReviewSurface({
    proposals: [motorProposal],
    answers: specimenAnswers(),
    answerScopes: new Map(),
    locks: [],
    knownVehicles: [SPECIMEN_VAN],
    taxYear: TAX_YEAR,
  });

  expect(review.vanRunnerQuestions.map((question) => question.kind)).toContain(
    "motor_method",
  );
  expect(
    review.remainingRunnerQuestions.some(
      (question) => question.kind === "motor_method",
    ),
  ).toBe(false);
  expect(
    review.vanRunnerQuestions.length + review.remainingRunnerQuestions.length,
  ).toBe(review.runnerQuestions.length);
  expect(
    surface().remainingRunnerQuestions.some(
      (question) => question.kind === "turnover_declared",
    ),
  ).toBe(true);
});

it("keeps a car's questions in the lower runner when there is no van", () => {
  const car = { id: "car-1", label: "Car", kind: "car" as const };
  const split = splitVanRunnerQuestions([
    {
      id: "motor_method:car-1",
      kind: "motor_method",
      vehicle: car,
      locked: null,
    },
  ]);

  expect(split.vanQuestions).toHaveLength(0);
  expect(split.remainingQuestions.map((question) => question.kind)).toEqual([
    "motor_method",
  ]);
});

it("puts a mixed-vehicle merchant assignment in Van costs when a van is a choice", () => {
  const split = splitVanRunnerQuestions([
    {
      id: "vehicle_attribution:shell",
      kind: "vehicle_attribution",
      group: motorProposal.group,
      choices: [
        { vehicle: SPECIMEN_VAN, method: "actuals" },
        {
          vehicle: { id: "car-1", label: "Car", kind: "car" },
          method: "mileage",
        },
      ],
    },
  ]);

  expect(split.vanQuestions.map((question) => question.kind)).toEqual([
    "vehicle_attribution",
  ]);
  expect(split.remainingQuestions).toHaveLength(0);
});
