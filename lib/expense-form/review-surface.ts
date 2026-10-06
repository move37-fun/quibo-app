/**
 * The derivation both review surfaces share: scope filter → questions → cards →
 * the runner's remainder.
 *
 * ⚠️ WHY THIS IS A MODULE AND NOT TWO COPIES. There are now two screens that
 * show a subbie the AI's findings and ask about them — `/dashboard/questions`
 * (signed in) and `/upload/[token]/questions` (proved by the upload link) — and
 * they must differ in EXACTLY ONE thing: who owns the per-person artefacts. A
 * second hand-kept copy of this pipeline would drift on the parts that decide
 * what a subbie is asked and what reaches their return, and the drift would be
 * invisible: both screens would render, both would look right, and only one
 * would be asking the full set.
 *
 * Pure — no I/O, no session, no store. The caller reads the four inputs and
 * decides what to do with a failed read; this function only derives.
 */

import type { Disposition } from "@/lib/dispositions/store";
import type { Proposal } from "@/lib/expense-categorize/types";
import type { MethodLock, Vehicle } from "@/lib/live-questions/method-lock";
import { buildQuestions } from "@/lib/live-questions/questions";
import type { Answer, Question } from "@/lib/live-questions/types";
import { type ScopedAnswerList, splitByScope } from "./answer-scope";
import { buildExpenseForm } from "./build";
import type { ExpenseForm } from "./types";

export interface ReviewSurfaceInput {
  proposals: readonly Proposal[];
  /** Straight from `listAnswers` — UNFILTERED. This function applies the scope split. */
  answers: readonly Answer[];
  /**
   * From `listAnswerScopes`. ⚠️ The caller must have already refused on `null`
   * — "we could not read what these answers were about" is not the same as
   * "they have no scope", and treating it as the latter reopens the
   * claim-widening defect. The type here is non-nullable so that refusal
   * cannot be forgotten inside this function.
   */
  answerScopes: ReadonlyMap<string, string | null>;
  locks: readonly MethodLock[];
  knownVehicles: readonly Vehicle[];
  taxYear: string;
  /**
   * This lead's PER-LINE decisions, from `DispositionStore.listDispositions`.
   *
   * ⚠️ The caller must have already refused on `null`, exactly as for
   * `answerScopes`: "we could not read what this customer decided per line" is
   * not "they decided nothing", and reading it as the latter silently reverts
   * every ledger correction to the merchant group's own answer while the screen
   * carries on rendering. The type here is non-nullable so that refusal cannot
   * be forgotten inside this function.
   *
   * Handed to `buildQuestions` AND to `buildExpenseForm` (which passes it on to
   * `applyAnswers` internally), so both screens ask and claim from one map.
   */
  dispositions?: ReadonlyMap<string, Disposition>;
}

export interface ReviewSurface {
  /**
   * The answers that still COUNT, after the scope split. Callers hand this —
   * never the raw list — to `applyAnswers`, `editableAnswers` and
   * `recomputeInputFromAnswers`, which is the placement that stops a stale
   * answer reaching the figure while the cards correctly re-ask it.
   *
   * Branded, so "never the raw list" is a compile error at `caseFigureFrom`
   * rather than a sentence in this doc — see `ScopedAnswerList`.
   */
  scopedAnswers: ScopedAnswerList;
  /** A since-widened group's answers, offered back as "you previously said…". */
  staleAnswers: ReadonlyMap<string, Answer>;
  /** Everything still outstanding, cards and runner alike. */
  questions: readonly Question[];
  expenseForm: ExpenseForm;
  /**
   * The outstanding questions NO card field can answer — turnover, CIS
   * materials, disposal, and every per-vehicle motor question beyond
   * `vehicle_private_use`. Van follow-ups render inside Van costs; the rest
   * remain in the runner below the cards.
   *
   * Derived by WALKING THE CARDS rather than enumerating `QuestionKind`s: a
   * hand-kept list rots the first time a card gains a field for a kind it used
   * to lack, silently double-asking it — once via the card, once via the
   * runner — for ever after. Reading it off the cards means this remainder
   * shrinks on its own as `lib/expense-form` grows.
   */
  runnerQuestions: readonly Question[];
  /** Van follow-ups shown inside the Van costs category. */
  vanRunnerQuestions: readonly Question[];
  /** Questions still shown after the cost groups. */
  remainingRunnerQuestions: readonly Question[];
}

function isVanRunnerQuestion(question: Question): boolean {
  if (question.kind === "vehicle_attribution") {
    return question.choices.some((choice) => choice.vehicle.kind === "van");
  }
  return "vehicle" in question && question.vehicle.kind === "van";
}

export function splitVanRunnerQuestions(questions: readonly Question[]): {
  vanQuestions: readonly Question[];
  remainingQuestions: readonly Question[];
} {
  const vanQuestions: Question[] = [];
  const remainingQuestions: Question[] = [];
  for (const question of questions) {
    (isVanRunnerQuestion(question) ? vanQuestions : remainingQuestions).push(
      question,
    );
  }
  return { vanQuestions, remainingQuestions };
}

/**
 * Every `questionId` a `CardField` could write to, across every card
 * `buildExpenseForm` produced — "what the form CAN ask".
 *
 * ⚠️ EXPORTED FOR ITS TEST, not for production callers — `deriveReviewSurface`
 * below is the only one. It is the half of `runnerQuestions` that decides
 * whether a question is asked twice on one page, and asserting that through
 * rendered output tests it far less directly; a test that re-implemented this
 * walk would assert nothing about the real one.
 */
export function reachableQuestionIds(form: ExpenseForm): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const card of form.cards) {
    for (const field of card.fields) {
      if (field.questionId !== null) ids.add(field.questionId);
    }
  }
  return ids;
}

export function deriveReviewSurface(input: ReviewSurfaceInput): ReviewSurface {
  // ⚠️ THE SCOPE FILTER, APPLIED ONCE, HERE — before ANY derivation runs.
  // It used to live inside `buildExpenseForm`, which the questions page
  // reaches only on the outstanding-questions branch, so `buildQuestions`
  // (which decides whether that branch is taken) and the figure both saw the
  // unfiltered list. A subbie who answered everything and then uploaded
  // another statement adding lines to an answered group took the all-answered
  // branch, their stale "All for work" was applied to the widened group, and
  // the refund grew with nothing on screen to say so. Every figure involved is
  // real, so it reconciles perfectly.
  const { inScope: scopedAnswers, stale: staleAnswers } = splitByScope(
    input.answers,
    input.proposals,
    input.answerScopes,
  );

  // ONE map for both derivations below — see `ReviewSurfaceInput.dispositions`.
  const dispositions = input.dispositions ?? new Map();

  const questions = buildQuestions(
    input.proposals,
    scopedAnswers,
    input.locks,
    input.knownVehicles,
    dispositions,
  );

  const expenseForm = buildExpenseForm({
    proposals: input.proposals,
    dispositions,
    // Already filtered above, with the stale half passed through so a re-asked
    // field can offer the old value as a suggestion.
    answers: scopedAnswers,
    staleAnswers,
    locks: input.locks,
    knownVehicles: input.knownVehicles,
    taxYear: input.taxYear,
  });

  const reachable = reachableQuestionIds(expenseForm);

  const runnerQuestions = questions.filter(
    (question) => question.kind !== "stays_away" && !reachable.has(question.id),
  );
  const { vanQuestions, remainingQuestions } =
    splitVanRunnerQuestions(runnerQuestions);

  return {
    scopedAnswers,
    staleAnswers,
    questions,
    expenseForm,
    runnerQuestions,
    vanRunnerQuestions: vanQuestions,
    remainingRunnerQuestions: remainingQuestions,
  };
}
