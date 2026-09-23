"use client";

/**
 * Ask the outstanding live questions, one screen at a time.
 *
 * `buildQuestions()` hands this an ordered, OUTSTANDING-only set (already
 * answered questions are gone) — this component's only job is to render each
 * one and turn a customer's input into the matching `Answer`, then hand it to
 * `onAnswer` and move on. It holds no persistence of its own: the caller
 * (`LiveQuestionsFlow` at the foot of this file) owns POSTing to the API and
 * re-deriving `questions` for the next render, and reports back whether the
 * answer was saved so this component knows whether it may advance.
 *
 * TWO layout modes, not nine — mirrors Aaron's own confidence split
 * (lib/expense-categorize/types.ts's `ConfidenceBand` doc): every
 * `confirm_batch` question (his HIGH-confidence matches) is collapsed into
 * ONE checklist screen so confirming a dozen obvious merchants isn't a dozen
 * taps, while every other kind — including the LOWER-confidence
 * `confirm_group` — still gets its own full screen, because that is exactly
 * the uncertainty a list view would let a customer skim past.
 *
 * Two rules carried from the brief, both load-bearing:
 * 1. "Fewer than 25 hours" for use-of-home is a VALID answer, not a
 *    validation error — see UseOfHomeHoursQuestion below. The explanatory
 *    line is static and always shown, never a red/alert state.
 * 2. The phone (and any future) apportionment input starts EMPTY. Aaron's
 *    "~10% is typical" guidance is text, never a `defaultValue` — prefilling
 *    it would make the apportionment ours, which is what "we are software,
 *    not agents" forbids.
 */

import { ChevronLeft } from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  SegmentedRadio,
  SegmentedRadioItem,
} from "@/components/ui/segmented-radio";
import type {
  VehicleFinanceType,
  VehicleOwnerOption,
} from "@/config/capital-allowances";
import type { DisposalAssetKind } from "@/config/disposal";
import {
  type ExpenseCategoryId,
  expenseCategoryById,
  USE_OF_HOME_MIN_HOURS_PER_MONTH,
} from "@/config/expense-categories";
import {
  MILEAGE_OPEN_TO_NEW_VEHICLES,
  PHONE_PRIVATE_USE_GUIDANCE,
} from "@/config/live-questions";
import {
  NOT_BUSINESS,
  TRANSACTION_CATEGORIES,
} from "@/lib/expense-form/transaction-categories";
import type { AnswerOwnership } from "@/lib/live-questions/answer-ownership";
import {
  describeAnswer,
  replaceability,
} from "@/lib/live-questions/describe-answer";
import type { Vehicle, VehicleKind } from "@/lib/live-questions/method-lock";
import type { AnswerDraft, Question } from "@/lib/live-questions/types";
import { formatPence, parseAmountToPence } from "@/lib/statement-parse/money";
import { cn } from "@/lib/utils";
import { CategoryOptions } from "./CategoryOptions";
import { GroupLines } from "./GroupLines";

export interface QuestionRunnerProps {
  /** The OUTSTANDING set — already-answered questions must not appear here. */
  questions: readonly Question[];
  /**
   * Called once per answer produced. Never batched into a single call for a
   * screen.
   *
   * Resolves TRUE when the answer was actually saved. The runner advances only
   * on true: an answer that failed to save has not been recorded anywhere, so
   * skipping past it shows the customer a flow that moved on from a question
   * they will simply be asked again — and, when the failure is deterministic,
   * a loop they cannot get out of.
   */
  onAnswer: (answer: AnswerDraft) => Promise<boolean>;
}

/** A native `<select>` styled to match `Input` — see the module doc for why a
 * native element rather than the Base UI `Select` is used here: Base UI's
 * popup positions itself through Floating UI, which needs real layout
 * measurements jsdom does not provide, making it the flakiest thing to test
 * in this whole runner. A native `<select>` is fully keyboard/touch
 * accessible on its own and needs no such measurement. */
const nativeSelectClass = cn(
  "h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm",
);

type Step =
  | { kind: "sweep"; questions: readonly Question[] }
  | { kind: "personal_sweep"; questions: readonly Question[] }
  | {
      kind: "vehicle";
      vehicle: Vehicle;
      questions: readonly Question[];
    }
  | { kind: "single"; question: Question };

/**
 * A step already answered in this sitting, kept so it can be re-opened.
 *
 * WHY IT HAS TO BE KEPT HERE. `buildQuestions` returns the OUTSTANDING set by
 * design, and the page re-derives it after every save — so an answered question
 * leaves `questions` a moment after it is answered, and `index` resets to the top
 * of the new list. That is exactly why the flow was forward-only: by the time a
 * customer wanted to go back, there was nothing behind them to go back TO.
 *
 * The sweeps carry their submitted answers rather than a checkbox map, because the
 * map is a detail of how they are rendered and the answers are what was actually
 * recorded. Re-opening seeds the controls from them.
 */
type AnsweredStep =
  | { kind: "single"; question: Question; answer: AnswerDraft }
  | {
      kind: "sweep" | "personal_sweep";
      questions: readonly Question[];
      answers: readonly AnswerDraft[];
    };

/**
 * Why this step cannot be re-answered, or null when it can.
 *
 * A sweep is always replaceable: every answer it produces is a `confirm_batch` or
 * `personal_spend`, and `live_question_answers` is append-only read
 * latest-per-question, so a second pass supersedes the first. Only two single
 * answers are fixed — see `replaceability` for which, and why the rule lives
 * outside this component.
 */
function lockedReason(step: AnsweredStep): string | null {
  if (step.kind !== "single") return null;
  const verdict = replaceability(step.answer);
  return verdict.replaceable ? null : verdict.reason;
}

/** Seed BatchSweep's checkboxes from what was submitted last time. */
function checkedFrom(answers: readonly AnswerDraft[]): Record<string, boolean> {
  const seeded: Record<string, boolean> = {};
  for (const answer of answers) {
    if (answer.kind === "confirm_batch" || answer.kind === "confirm_group") {
      seeded[answer.questionId] = answer.accepted;
    }
  }
  return seeded;
}

/** Seed PersonalSweep's pickers from what was submitted last time. */
function choiceFrom(
  answers: readonly AnswerDraft[],
): Record<string, ExpenseCategoryId | typeof NOT_BUSINESS> {
  const seeded: Record<string, ExpenseCategoryId | typeof NOT_BUSINESS> = {};
  for (const answer of answers) {
    if (answer.kind === "personal_spend") {
      seeded[answer.questionId] = answer.category ?? NOT_BUSINESS;
    }
  }
  return seeded;
}

/**
 * Split into TWO checklist steps — the `confirm_batch` sweep and the
 * `personal_spend` sweep — plus one step per remaining question.
 *
 * The confirm sweep is placed first because it is the fastest set to clear. The
 * personal sweep follows it and precedes the singles: it is the other screen a
 * customer can clear in one press, and putting both bulk screens up front
 * shortens the visible queue for everything needing individual attention.
 *
 * The two sweeps are deliberately NOT merged. They ask opposite questions —
 * "these are in, uncheck any that aren't" versus "these are out, pick any that
 * were for work" — and one screen carrying both defaults is how a customer
 * confirms the wrong direction.
 */
function buildSteps(questions: readonly Question[]): Step[] {
  const sweep = questions.filter((q) => q.kind === "confirm_batch");
  const personal = questions.filter((q) => q.kind === "personal_spend");
  const singles = questions.filter(
    (q) => q.kind !== "confirm_batch" && q.kind !== "personal_spend",
  );
  const vehicleQuestions = new Map<
    string,
    { vehicle: Vehicle; questions: Question[] }
  >();
  const steps: Step[] = [];
  for (const question of singles) {
    if ("vehicle" in question) {
      const current = vehicleQuestions.get(question.vehicle.id);
      if (current) {
        current.questions.push(question);
      } else {
        const group = { vehicle: question.vehicle, questions: [question] };
        vehicleQuestions.set(question.vehicle.id, group);
        steps.push({ kind: "vehicle", ...group });
      }
    } else {
      steps.push({ kind: "single", question });
    }
  }
  if (personal.length > 0)
    steps.unshift({ kind: "personal_sweep", questions: personal });
  if (sweep.length > 0) steps.unshift({ kind: "sweep", questions: sweep });
  return steps;
}

export function QuestionRunner({ questions, onAnswer }: QuestionRunnerProps) {
  const steps = useMemo(() => buildSteps(questions), [questions]);
  const [index, setIndex] = useState(0);
  const advance = () => setIndex((i) => i + 1);

  /** Answered in this sitting, oldest first — the Back path. See `AnsweredStep`. */
  const [history, setHistory] = useState<AnsweredStep[]>([]);
  /**
   * How many replaceable answers back the customer currently is; 0 is "in the queue".
   *
   * A DEPTH rather than a copy of the step being edited, so pressing Back twice
   * walks two answers back instead of re-opening the same one — and so the entry
   * being edited is always read fresh out of `history`, never a stale snapshot.
   */
  const [backDepth, setBackDepth] = useState(0);

  // A re-derived question set is a NEW list with the answered questions already
  // removed — and possibly with questions that did not exist a moment ago, since
  // `apportionment` only comes into being once its confirm answer lands. Keeping
  // the old index against that list would skip straight past them. Reset to the
  // top instead: the caller only ever hands us the OUTSTANDING set, so its first
  // entry is by construction the next thing to ask.
  //
  // Done during render rather than in an effect (React's "adjust state when a
  // prop changes" pattern) so no intermediate frame renders the wrong step.
  //
  // `history` and `backDepth` deliberately SURVIVE this reset: the refresh that
  // changes `questions` is the one that lands after a save, and clearing the Back
  // path there would undo this whole feature on the very event that creates it.
  const [renderedFor, setRenderedFor] = useState(questions);
  if (renderedFor !== questions) {
    setRenderedFor(questions);
    setIndex(0);
  }

  // Positions in `history` that answering again would actually change. The two
  // fixed answers are stepped OVER rather than offered — see `replaceability`.
  const editable: number[] = [];
  for (const [position, step] of history.entries()) {
    if (lockedReason(step) === null) editable.push(position);
  }

  const editingIndex =
    backDepth > 0 ? (editable[editable.length - backDepth] ?? null) : null;
  const editing = editingIndex === null ? null : history[editingIndex];
  const canGoBack = backDepth < editable.length;

  // Shown when the answer a customer would EXPECT Back to reach is one of the
  // fixed ones. Without it, Back appearing to skip a screen looks like a bug.
  const newest = history.at(-1);
  const skippedNote = editing || !newest ? null : lockedReason(newest);

  /** Advance only on a SAVED answer — see `onAnswer`'s doc. */
  async function submit(question: Question, answer: AnswerDraft) {
    if (!(await onAnswer(answer))) return;
    setHistory((prev) => [...prev, { kind: "single", question, answer }]);
    advance();
  }

  /** A vehicle remains one beat while its saved questions disappear on refresh. */
  async function submitVehicle(question: Question, answer: AnswerDraft) {
    if (!(await onAnswer(answer))) return;
    setHistory((prev) => [...prev, { kind: "single", question, answer }]);
  }

  /** Record a re-answer over the entry being edited, then rejoin the queue. */
  async function submitEdit(answer: AnswerDraft) {
    if (!(await onAnswer(answer))) return;
    setHistory((prev) =>
      prev.map((step, position) =>
        position === editingIndex && step.kind === "single"
          ? { ...step, answer }
          : step,
      ),
    );
    setBackDepth(0);
  }

  /** Same, for a re-submitted sweep — its rows are saved by the sweep itself. */
  function commitSweepEdit(answers: readonly AnswerDraft[]) {
    setHistory((prev) =>
      prev.map((step, position) =>
        position === editingIndex && step.kind !== "single"
          ? { ...step, answers }
          : step,
      ),
    );
    setBackDepth(0);
  }

  const step = steps[index];

  let body: ReactNode;
  if (editing?.kind === "single") {
    body = (
      <SingleQuestion
        question={editing.question}
        onAnswer={(answer) => {
          void submitEdit(answer);
        }}
      />
    );
  } else if (editing?.kind === "sweep") {
    body = (
      <BatchSweep
        questions={editing.questions}
        onAnswer={onAnswer}
        onDone={commitSweepEdit}
        initialChecked={checkedFrom(editing.answers)}
      />
    );
  } else if (editing?.kind === "personal_sweep") {
    body = (
      <PersonalSweep
        questions={editing.questions}
        onAnswer={onAnswer}
        onDone={commitSweepEdit}
        initialChoice={choiceFrom(editing.answers)}
      />
    );
  } else if (!step) {
    body = (
      <Card>
        <CardHeader>
          <CardTitle>Nothing left to answer right now</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          <p>We&apos;ll ask if anything else comes up.</p>
        </CardContent>
      </Card>
    );
  } else if (step.kind === "sweep") {
    body = (
      <BatchSweep
        questions={step.questions}
        onAnswer={onAnswer}
        onDone={(answers) => {
          setHistory((prev) => [
            ...prev,
            { kind: "sweep", questions: step.questions, answers },
          ]);
          advance();
        }}
      />
    );
  } else if (step.kind === "personal_sweep") {
    body = (
      <PersonalSweep
        questions={step.questions}
        onAnswer={onAnswer}
        onDone={(answers) => {
          setHistory((prev) => [
            ...prev,
            { kind: "personal_sweep", questions: step.questions, answers },
          ]);
          advance();
        }}
      />
    );
  } else if (step.kind === "vehicle") {
    body = (
      <section
        className="space-y-3"
        aria-label={`${step.vehicle.label} questions`}
      >
        <p className="text-muted-foreground text-sm">
          Tell us everything about this vehicle in one place.
        </p>
        {step.questions.map((question) => (
          <SingleQuestion
            key={question.id}
            question={question}
            onAnswer={(answer) => {
              void submitVehicle(question, answer);
            }}
          />
        ))}
      </section>
    );
  } else {
    body = (
      <SingleQuestion
        question={step.question}
        // The per-kind components stay synchronous and know nothing about
        // persistence; `submit` owns the await and the advance decision.
        onAnswer={(answer) => {
          void submit(step.question, answer);
        }}
      />
    );
  }

  // A vehicle's questions share one screen, so answers saved within that screen
  // do not each increase the screen count while the same vehicle remains active.
  const completedNonVehicleSteps = history.filter(
    (answered) =>
      answered.kind !== "single" || !("vehicle" in answered.question),
  ).length;
  const currentVehicleIds = new Set(
    questions.flatMap((question) =>
      "vehicle" in question ? [question.vehicle.id] : [],
    ),
  );
  // A vehicle is complete only after the refreshed question set contains no
  // further fact for it. Marking it complete when the current screen happened
  // to contain one question is too early: answering that question can reveal
  // the next dependency for the same vehicle.
  const completedVehicleIds = new Set(
    history.flatMap((answered) =>
      answered.kind === "single" &&
      "vehicle" in answered.question &&
      !currentVehicleIds.has(answered.question.vehicle.id)
        ? [answered.question.vehicle.id]
        : [],
    ),
  );
  const completedSteps = completedNonVehicleSteps + completedVehicleIds.size;
  const totalSteps = completedSteps + steps.length;
  const currentPosition =
    editingIndex === null
      ? Math.min(totalSteps, completedSteps + index + 1)
      : Math.min(totalSteps, editingIndex + 1);
  const activeQuestion =
    editing?.kind === "single"
      ? editing.question
      : step?.kind === "single"
        ? step.question
        : null;
  const activeVehicle =
    step?.kind === "vehicle"
      ? step.vehicle
      : activeQuestion && "vehicle" in activeQuestion
        ? activeQuestion.vehicle
        : null;
  const vehicleIds = [
    ...new Set([
      ...history.flatMap((answered) =>
        answered.kind === "single" && "vehicle" in answered.question
          ? [answered.question.vehicle.id]
          : [],
      ),
      ...currentVehicleIds,
    ]),
  ];
  const vehiclePosition = activeVehicle
    ? vehicleIds.indexOf(activeVehicle.id) + 1
    : 0;

  return (
    <div className="flex flex-col gap-3">
      {totalSteps > 0 ? (
        <div className="flex items-center justify-between gap-3 text-sm font-medium">
          <span>
            {currentPosition} of {totalSteps}
          </span>
          {activeVehicle ? (
            <span className="text-muted-foreground">
              Vehicle {vehiclePosition} of {vehicleIds.length}
            </span>
          ) : null}
        </div>
      ) : null}
      {/* ABOVE the question, because it changes what the screen means: this is a
          second pass over something already recorded, not a new question. */}
      {editing ? (
        <PreviousAnswer
          answer={
            editing.kind === "single" ? editing.answer : editing.answers.at(0)
          }
          count={editing.kind === "single" ? 1 : editing.answers.length}
        />
      ) : null}
      {body}
      <FlowNav
        canGoBack={canGoBack}
        onBack={() => setBackDepth((depth) => depth + 1)}
        editing={editing !== null}
        onCancelEdit={() => setBackDepth(0)}
        skippedNote={skippedNote}
      />
    </div>
  );
}

/**
 * What the customer said last time, above a question being re-answered.
 *
 * SHOWN RATHER THAN PRE-FILLED, and that is a deliberate trade. Seeding twenty
 * question components from a stored answer means twenty hand-written expressions
 * mapping fields into inputs, on a flow whose output is a tax return — twenty
 * chances to put the CIS figure in the turnover box, none of which the type system
 * would catch, because both are `Pence`. One formatter with one test per answer
 * kind carries the same information at a fraction of the risk, and retyping a
 * corrected figure is no worse than editing a prefilled one.
 *
 * The sweeps ARE seeded, because there the state is one checkbox map and a blank
 * screen would be actively misleading: `BatchSweep` defaults to all-accepted, so
 * an unseeded second pass would silently re-accept a row the customer had unticked.
 */
export function PreviousAnswer({
  answer,
  count,
}: {
  answer: AnswerDraft | undefined;
  count: number;
}) {
  if (!answer) return null;

  return (
    <div className="rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm">
      <p className="font-semibold">You&apos;ve already answered this one</p>
      {count > 1 ? (
        <p className="text-muted-foreground mt-0.5">
          Your answers are filled in below. Change any of them and confirm
          again.
        </p>
      ) : (
        <p className="text-muted-foreground mt-0.5">
          You said:{" "}
          <span className="text-foreground">{describeAnswer(answer)}</span>.
          Answering again replaces it.
        </p>
      )}
    </div>
  );
}

/**
 * Back, and the way out of an edit.
 *
 * BELOW the question so it never competes with the answer control, and rendered on
 * EVERY step including "nothing left to answer" — reaching the end and finding no
 * way back to an earlier figure is the complaint this exists to answer.
 */
function FlowNav({
  canGoBack,
  onBack,
  editing,
  onCancelEdit,
  skippedNote,
}: {
  canGoBack: boolean;
  onBack: () => void;
  editing: boolean;
  onCancelEdit: () => void;
  skippedNote: string | null;
}) {
  if (!canGoBack && !editing) {
    return skippedNote ? (
      <p className="text-muted-foreground text-xs">{skippedNote}</p>
    ) : null;
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        {canGoBack ? (
          <Button type="button" variant="outline" size="sm" onClick={onBack}>
            <ChevronLeft className="size-4" aria-hidden />
            Change an earlier answer
          </Button>
        ) : null}
        {editing ? (
          <Button
            type="button"
            variant="subtle-link"
            size="sm"
            onClick={onCancelEdit}
          >
            Leave it as it is
          </Button>
        ) : null}
      </div>
      {/* Says why Back appears to have skipped a screen. Without it, a customer
          who just chose a mileage method sees Back land somewhere else. */}
      {skippedNote ? (
        <p className="text-muted-foreground text-xs">{skippedNote}</p>
      ) : null}
    </div>
  );
}

export function SingleQuestion({
  question,
  onAnswer,
}: {
  question: Question;
  onAnswer: (answer: AnswerDraft) => void;
}) {
  switch (question.kind) {
    case "vehicle_roster":
      return <VehicleRosterQuestion question={question} onAnswer={onAnswer} />;
    case "motor_method":
      return <MotorMethodQuestion question={question} onAnswer={onAnswer} />;
    case "vehicle_attribution":
      return (
        <VehicleAttributionQuestion question={question} onAnswer={onAnswer} />
      );
    case "use_of_home_hours":
      return (
        <UseOfHomeHoursQuestion questionId={question.id} onAnswer={onAnswer} />
      );
    case "use_of_home_months":
      return (
        <UseOfHomeMonthsQuestion questionId={question.id} onAnswer={onAnswer} />
      );
    case "missing_vehicle_costs":
      return (
        <MissingVehicleCostsQuestion question={question} onAnswer={onAnswer} />
      );
    case "turnover_declared":
      return (
        <TurnoverDeclaredQuestion
          questionId={question.id}
          onAnswer={onAnswer}
        />
      );
    case "cis_materials_declared":
      return (
        <CisMaterialsDeclaredQuestion
          questionId={question.id}
          onAnswer={onAnswer}
        />
      );
    case "disposal_asset_kind":
      return (
        <DisposalAssetKindQuestion question={question} onAnswer={onAnswer} />
      );
    case "disposal_proceeds":
      return (
        <DisposalProceedsQuestion
          questionId={question.id}
          onAnswer={onAnswer}
        />
      );
    // The casts below are a STRUCTURAL TS LIMITATION, not a runtime gap:
    // confirm_batch/confirm_group share ONE member shape in the `Question` union
    // (same fields, just a wider `kind`), and so do
    // place_unknown/cash_withdrawal. Switch narrowing excludes OTHER union
    // members entirely, but cannot narrow a SHARED member's own `kind`
    // property away from a sibling literal value it still structurally
    // allows. The case labels above already guarantee which value `kind`
    // actually holds at runtime.
    case "confirm_batch":
    case "confirm_group":
      return (
        <ConfirmQuestion
          question={
            question as Question & { kind: "confirm_batch" | "confirm_group" }
          }
          onAnswer={onAnswer}
        />
      );
    case "place_unknown":
      return (
        <PlaceUnknownQuestion
          question={question as Question & { kind: "place_unknown" }}
          onAnswer={onAnswer}
        />
      );
    case "cash_withdrawal":
      return (
        <CashWithdrawalQuestion
          question={question as Question & { kind: "cash_withdrawal" }}
          onAnswer={onAnswer}
        />
      );
    case "personal_spend":
      return <PersonalSpendQuestion question={question} onAnswer={onAnswer} />;
    case "apportionment":
      return <ApportionmentQuestion question={question} onAnswer={onAnswer} />;
    case "vehicle_private_use":
      return (
        <VehiclePrivateUseQuestion question={question} onAnswer={onAnswer} />
      );
    case "vehicle_acquisition":
      return (
        <VehicleAcquisitionQuestion question={question} onAnswer={onAnswer} />
      );
    case "vehicle_co2":
      return <VehicleCo2Question question={question} onAnswer={onAnswer} />;
    case "vehicle_new_and_unused":
      return (
        <VehicleNewAndUnusedQuestion question={question} onAnswer={onAnswer} />
      );
    case "vehicle_finance_owner_option":
      return (
        <VehicleFinanceOwnerOptionQuestion
          question={question}
          onAnswer={onAnswer}
        />
      );
    case "vehicle_finance_type":
      return (
        <VehicleFinanceTypeQuestion question={question} onAnswer={onAnswer} />
      );
    default: {
      // Exhaustiveness check: a new QuestionKind added to types.ts without a
      // case here is a compile error, not a silently-blank screen.
      const _exhaustive: never = question;
      return _exhaustive;
    }
  }
}

/** Customer-facing label for each `VehicleKind`, used once a vehicle is added. */
const VEHICLE_KIND_LABEL: Record<VehicleKind, string> = {
  car: "car",
  van: "van",
  motorcycle: "motorcycle",
};

/**
 * Which vehicles they used for work this year.
 *
 * Asked before any other motor question, because HMRC's method rule is per
 * vehicle and there is nothing to ask about until the vehicles are named. A
 * returning subbie ticks the ones they already told us about — that tick IS the
 * "same vehicle as last year?" answer, and it is what carries the method lock
 * forward to the right van.
 *
 * Labels are the customer's own words and never a registration number: see the
 * `Vehicle` type. Ids are minted by the API, so a vehicle named here posts
 * `id: null` and comes back with a real one.
 */
function VehicleRosterQuestion({
  question,
  onAnswer,
}: {
  question: Question & { kind: "vehicle_roster" };
  onAnswer: (answer: AnswerDraft) => void;
}) {
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [added, setAdded] = useState<
    readonly { label: string; kind: VehicleKind }[]
  >([]);
  const [draft, setDraft] = useState("");
  // The kind for the vehicle currently being typed. NO default: car and van now
  // decide a capital allowance, not just a mileage rate (see VehicleKind's doc
  // in lib/live-questions/method-lock.ts), so pre-selecting either one would
  // silently misstate a customer's answer they never gave. `null` means "not
  // yet chosen", and Add stays disabled until it is.
  const [draftKind, setDraftKind] = useState<VehicleKind | null>(null);

  const trimmedDraft = draft.trim();
  const entries = [
    ...question.known
      .filter((v) => picked.includes(v.id))
      // The stored kind rides along, but the SERVER re-reads it from its own
      // row for an existing vehicle — this value is never what decides the rate.
      .map((v) => ({
        id: v.id as string | null,
        label: v.label,
        kind: v.kind,
      })),
    ...added.map(({ label, kind }) => ({
      id: null as string | null,
      label,
      kind,
    })),
  ];

  return (
    <Card>
      <CardHeader>
        <CardTitle>Which vehicles did you use for work?</CardTitle>
        <CardDescription>
          List each one separately. You can claim mileage on one vehicle and
          actual costs on another. HMRC treats each vehicle on its own.
          {question.allowNone
            ? " If you didn't use a vehicle for work this year, say so below."
            : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {question.known.length > 0 && (
          <div className="flex flex-col gap-2">
            <p className="text-sm text-muted-foreground">
              Vehicles you&apos;ve told us about before:
            </p>
            {question.known.map((vehicle) => (
              // `htmlFor`/`id` rather than wrapping the control: Base UI's
              // Checkbox renders a <button>, not an <input>, so a wrapping
              // <label> associates with nothing and the label text is not a
              // click target or an accessible name.
              <div key={vehicle.id} className="flex items-center gap-2 text-sm">
                <Checkbox
                  id={`vehicle-${vehicle.id}`}
                  checked={picked.includes(vehicle.id)}
                  onCheckedChange={(checked) =>
                    setPicked((current) =>
                      checked
                        ? [...current, vehicle.id]
                        : current.filter((id) => id !== vehicle.id),
                    )
                  }
                />
                <label htmlFor={`vehicle-${vehicle.id}`}>{vehicle.label}</label>
              </div>
            ))}
          </div>
        )}

        {/* Every added vehicle now shows its kind — there is no majority
            segment left to leave unlabelled once car and van are separate. */}
        {added.map(({ label, kind }) => (
          <p key={label} className="text-sm">
            {label}: {VEHICLE_KIND_LABEL[kind]}
          </p>
        ))}

        <div className="flex gap-2">
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="e.g. White Transit"
            maxLength={60}
          />
          <Button
            variant="outline"
            disabled={
              trimmedDraft.length === 0 ||
              added.some((v) => v.label === trimmedDraft) ||
              entries.length >= 10 ||
              draftKind === null
            }
            onClick={() => {
              // Belt-and-braces alongside `disabled` above: the button cannot
              // be clicked with no kind chosen, but this keeps the compiler's
              // narrowing (and the invariant) explicit rather than casting.
              if (draftKind === null) return;
              setAdded((current) => [
                ...current,
                { label: trimmedDraft, kind: draftKind },
              ]);
              setDraft("");
              setDraftKind(null);
            }}
          >
            Add
          </Button>
        </div>

        {/* Asked because the kind now decides TWO things: HMRC pays a
            DIFFERENT mileage rate for motorcycles (24p) than for cars and vans
            (45p/25p, and we compute only the latter), AND only a car earns a
            capital allowance under the cash basis while a van's purchase is an
            ordinary expense. A vehicle never asked about would silently be
            priced at nearly double the approved mileage rate, or lose (or gain)
            an allowance it was never asked to have. */}
        <div className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground" id="vehicle-kind-label">
            Is it a car, a van, or a motorcycle?
          </p>
          <SegmentedRadio
            aria-labelledby="vehicle-kind-label"
            value={draftKind}
            onValueChange={(value) => setDraftKind(value as VehicleKind)}
          >
            <SegmentedRadioItem value="car">Car</SegmentedRadioItem>
            <SegmentedRadioItem value="van">Van or pickup</SegmentedRadioItem>
            <SegmentedRadioItem value="motorcycle">
              Motorcycle
            </SegmentedRadioItem>
          </SegmentedRadio>
        </div>
      </CardContent>
      <CardFooter className="justify-end gap-2">
        {/* The way out of a question everyone is now asked. Rendered only when
            `allowNone` says nothing in this case's spend points at a vehicle:
            offering it to a subbie with fuel receipts would strand that spend
            unattributable. Without it, a subbie with no vehicle would sit on a
            screen whose only button is disabled — which is precisely why the
            roster used to be gated on motor spend. An empty roster is a real
            answer ("no vehicle"), so it settles the question rather than
            leaving it outstanding. */}
        {question.allowNone && (
          <Button
            variant="outline"
            onClick={() =>
              onAnswer({
                questionId: question.id,
                kind: "vehicle_roster",
                vehicles: [],
              })
            }
          >
            I didn&apos;t use a vehicle
          </Button>
        )}
        <Button
          disabled={entries.length === 0}
          onClick={() =>
            onAnswer({
              questionId: question.id,
              kind: "vehicle_roster",
              vehicles: entries,
            })
          }
        >
          Continue
        </Button>
      </CardFooter>
    </Card>
  );
}

/**
 * Which vehicle a motor cost belongs to.
 *
 * Only ever rendered when the case's vehicles are split across both methods —
 * `buildQuestions` does not emit this otherwise. Each option states what picking
 * it MEANS for this spend, because that consequence is the whole reason the
 * question is being asked and is not something a subbie should have to infer
 * from a choice they made three screens ago.
 */
function VehicleAttributionQuestion({
  question,
  onAnswer,
}: {
  question: Question & { kind: "vehicle_attribution" };
  onAnswer: (answer: AnswerDraft) => void;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Which vehicle was this for?</CardTitle>
        <CardDescription>
          {question.group.exampleDescription} ·{" "}
          {formatPence(question.group.totalPence)} across{" "}
          {question.group.lines.length} payment
          {question.group.lines.length === 1 ? "" : "s"}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {question.choices.map((choice) => (
          <Button
            key={choice.vehicle.id}
            variant="outline"
            className="h-auto justify-start whitespace-normal py-2 text-left"
            onClick={() =>
              onAnswer({
                questionId: question.id,
                kind: "vehicle_attribution",
                vehicleId: choice.vehicle.id,
              })
            }
          >
            {choice.vehicle.label}:{" "}
            {choice.method === "mileage"
              ? "on mileage, so this isn't claimed separately"
              : "on actual costs, so this is claimed"}
          </Button>
        ))}
      </CardContent>
    </Card>
  );
}

function MotorMethodQuestion({
  question,
  onAnswer,
}: {
  question: Question & { kind: "motor_method" };
  onAnswer: (answer: AnswerDraft) => void;
}) {
  const questionId = question.id;
  const vehicleId = question.vehicle.id;
  // A locked vehicle has no choice left to make — only miles to give. Starting
  // the screen already on the locked method skips a question whose answer HMRC
  // has already settled, and the route rejects any other value anyway.
  const [method, setMethod] = useState<"mileage" | "actuals" | null>(
    question.locked,
  );
  // Only reachable for a mileage-locked vehicle now, or if mileage is
  // reopened. Left as-is so reopening is one flag rather than a rebuild.
  // Never prefilled — same instinct as the phone apportionment below, just for
  // a figure rather than a percentage.
  const [miles, setMiles] = useState("");

  // ⛔ AN UNLOCKED VEHICLE NO LONGER HAS A CHOICE EITHER (Rich, 22 Sep 2026):
  // "Mileage expenses are no longer supported, all expenses come from bank
  // statements." Mileage is a figure typed from memory, and this journey's
  // whole claim is that every number traces to a document we hold.
  //
  // ⚠️ SO THE CONDITION IS `locked !== "mileage"`, NOT "no lock". A vehicle
  // already on mileage cannot be moved to actual costs (gov.uk: "you must
  // continue to do so as long as you use that vehicle for your business"), so
  // it still falls through to the miles question below. Collapsing the two
  // would silently reinterpret a locked subbie's claim as actual costs and
  // move their refund.
  if (question.locked !== "mileage" && !MILEAGE_OPEN_TO_NEW_VEHICLES) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{question.vehicle.label}</CardTitle>
          <CardDescription>
            {question.locked === "actuals"
              ? "You claimed actual running costs for this vehicle before, so it stays on actual costs. HMRC doesn’t allow switching methods for a vehicle you’re still using."
              : "We claim your actual running costs for this vehicle: fuel, repairs, tax and insurance, taken from the statements you sent and apportioned for business use."}
          </CardDescription>
        </CardHeader>
        <CardFooter className="justify-end">
          <Button
            onClick={() =>
              onAnswer({
                questionId,
                kind: "motor_method",
                vehicleId,
                method: "actuals",
                businessMiles: null,
              })
            }
          >
            Continue
          </Button>
        </CardFooter>
      </Card>
    );
  }

  // An actuals-locked vehicle has nothing at all left to ask: no choice, and no
  // miles. Record the carried-forward method so this year's case has its own
  // answer, and move on. Reachable only if mileage is reopened above; kept
  // because reopening must not also have to rebuild this.
  if (question.locked === "actuals") {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{question.vehicle.label}</CardTitle>
          <CardDescription>
            You claimed actual running costs for this vehicle before, so it
            stays on actual costs. HMRC doesn&apos;t allow switching methods for
            a vehicle you&apos;re still using.
          </CardDescription>
        </CardHeader>
        <CardFooter className="justify-end">
          <Button
            onClick={() =>
              onAnswer({
                questionId,
                kind: "motor_method",
                vehicleId,
                method: "actuals",
                businessMiles: null,
              })
            }
          >
            Continue
          </Button>
        </CardFooter>
      </Card>
    );
  }

  if (method === "mileage") {
    const parsed = miles.trim() === "" ? null : Number(miles);
    const valid = parsed !== null && Number.isFinite(parsed) && parsed >= 0;
    return (
      <Card>
        <CardHeader>
          <CardTitle>How many business miles?</CardTitle>
          {/*
           * TRUE AS WRITTEN, and it has to stay that way. This used to say
           * "we'll use HMRC's mileage rate to work out your claim", which is
           * two promises we cannot keep: no step computes the amount, and
           * choosing mileage drops every actual motor cost. The customer was
           * told a claim would be computed, lost their motor claim and got
           * nothing back. The design spec's own risk section requires the
           * opposite — they "must be told that plainly on screen rather than
           * left to discover a missing box".
           *
           * RECOMPUTE HAS NOW LANDED, so the previous note's own condition is
           * met and this copy has been rewritten. `mileageClaimPence` returns a
           * confirmed 2025/26 figure and `lib/recompute/` consumes it, so the
           * mileage amount DOES appear — on the summary at the end of this
           * flow. What must survive every rewrite is the first half: choosing
           * mileage drops every actual motor cost, and the customer has to be
           * told that plainly here rather than discover a missing box later.
           */}
          <CardDescription>
            We&apos;ll record your miles now. Choosing mileage means your fuel
            and other vehicle costs aren&apos;t claimed separately. We work out
            one mileage figure instead, and you&apos;ll see it in your total
            once you&apos;ve answered everything.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Input
            type="number"
            inputMode="decimal"
            min={0}
            value={miles}
            onChange={(e) => setMiles(e.target.value)}
            placeholder="e.g. 8,200"
          />
        </CardContent>
        <CardFooter className="justify-between">
          <Button variant="ghost" onClick={() => setMethod(null)}>
            Back
          </Button>
          <Button
            disabled={!valid}
            onClick={() =>
              onAnswer({
                questionId,
                kind: "motor_method",
                vehicleId,
                method: "mileage",
                businessMiles: parsed,
              })
            }
          >
            Continue
          </Button>
        </CardFooter>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          How do you want to claim for the {question.vehicle.label}?
        </CardTitle>
        {/*
         * PER VEHICLE, and the copy has to say so. Aaron ruled on 2026-08-10
         * that HMRC's published rule governs: "Once you use the flat rates for
         * a vehicle, you must continue to do so as long as you use that vehicle
         * for your business", and "You do not have to use flat rates for all
         * your vehicles." The previous wording ("this can't be switched later")
         * stated the broader per-person rule and would now be wrong twice over
         * — it hides that a NEW vehicle is a fresh choice, and it implies the
         * choice binds their other van too.
         */}
        <CardDescription>
          This choice sticks to this vehicle for as long as you use it for work.
          HMRC doesn&apos;t allow switching between mileage and actual costs for
          the same vehicle. You can still choose differently for a different
          vehicle.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <Button
          variant="outline"
          className="h-auto justify-start whitespace-normal py-2 text-left"
          onClick={() => setMethod("mileage")}
        >
          Mileage: a flat rate per business mile
        </Button>
        <Button
          variant="outline"
          className="h-auto justify-start whitespace-normal py-2 text-left"
          onClick={() =>
            onAnswer({
              questionId,
              kind: "motor_method",
              vehicleId,
              method: "actuals",
              businessMiles: null,
            })
          }
        >
          Actual costs: fuel, repairs, tax, insurance etc, apportioned for
          business use
        </Button>
      </CardContent>
    </Card>
  );
}

function UseOfHomeHoursQuestion({
  questionId,
  onAnswer,
}: {
  questionId: string;
  onAnswer: (answer: AnswerDraft) => void;
}) {
  const [hours, setHours] = useState("");
  const parsed = hours.trim() === "" ? null : Number(hours);
  const valid = parsed !== null && Number.isFinite(parsed) && parsed >= 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle>How many hours a month do you work from home?</CardTitle>
        <CardDescription>
          Admin, quoting, ordering materials: anything for the business done at
          home.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <Input
          type="number"
          inputMode="numeric"
          min={0}
          value={hours}
          onChange={(e) => setHours(e.target.value)}
          placeholder="e.g. 12"
        />
        {/*
         * STATIC, always shown, never conditional on the typed value and
         * never styled as an error. "Fewer than 25 hours" is a valid answer
         * — HMRC's simplified-expenses flat rate starts at 25 hours/month, so
         * below that there is simply no flat-rate claim, which the customer
         * needs to know BEFORE typing a number, not as a red flag after.
         */}
        <p className="text-sm text-muted-foreground">
          Fewer than {USE_OF_HOME_MIN_HOURS_PER_MONTH} hours a month means no
          flat-rate claim applies for use of home. That's fine, just tell us the
          real number.
        </p>
      </CardContent>
      <CardFooter className="justify-end">
        <Button
          disabled={!valid}
          onClick={() =>
            onAnswer({
              questionId,
              kind: "use_of_home_hours",
              hoursPerMonth: parsed as number,
            })
          }
        >
          Continue
        </Button>
      </CardFooter>
    </Card>
  );
}

/**
 * How many months of the year they worked from home.
 *
 * Only ever reached once the hours answer cleared the 25-hour floor
 * (`questions.ts` gates it), so the copy can assume a claim exists and ask only
 * about duration. HMRC's flat rate is charged per month, and assuming twelve
 * would over-claim for anyone who started trading part-way through the year —
 * which is why this is asked rather than defaulted.
 */
function UseOfHomeMonthsQuestion({
  questionId,
  onAnswer,
}: {
  questionId: string;
  onAnswer: (answer: AnswerDraft) => void;
}) {
  const [months, setMonths] = useState("");
  const parsed = months.trim() === "" ? null : Number(months);
  // Bounded at 12 to match the server rule: a tax year has twelve months, and a
  // larger figure would inflate the flat-rate claim with nothing downstream
  // noticing. Fractional is allowed — starting mid-month is ordinary.
  const valid =
    parsed !== null && Number.isFinite(parsed) && parsed >= 0 && parsed <= 12;

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          How many months of the year did you work from home like that?
        </CardTitle>
        <CardDescription>
          Count only the months you were trading and working those hours at
          home. If that was the whole year, say 12.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <Input
          type="number"
          inputMode="numeric"
          min={0}
          max={12}
          value={months}
          onChange={(e) => setMonths(e.target.value)}
          placeholder="e.g. 12"
        />
      </CardContent>
      <CardFooter className="justify-end">
        <Button
          disabled={!valid}
          onClick={() =>
            onAnswer({
              questionId,
              kind: "use_of_home_months",
              monthsWorkedFromHome: parsed as number,
            })
          }
        >
          Continue
        </Button>
      </CardFooter>
    </Card>
  );
}

/**
 * The customer's declaration of turnover and CIS deducted.
 *
 * Both figures are asked together because they come off the same statements and
 * a turnover with no CIS figure would compute a refund of the entire tax due.
 * Nothing here is derived: `leads` stores neither, the calculator's figures live
 * only in an analytics payload, and an imported cohort lead never saw a
 * calculator — see the `Answer` union's doc.
 */
function TurnoverDeclaredQuestion({
  questionId,
  onAnswer,
}: {
  questionId: string;
  onAnswer: (answer: AnswerDraft) => void;
}) {
  const [turnover, setTurnover] = useState("");
  const [cis, setCis] = useState("");
  // `parseAmountToPence` reads "-50" and "(50)" as NEGATIVE — it parses bank
  // statements, where a debit is printed both ways. The API rejects negatives,
  // so the button must be disabled rather than the request 400ing on a figure
  // the screen appeared to accept. Same reasoning as MissingVehicleCosts above.
  const turnoverPence =
    turnover.trim() === "" ? null : parseAmountToPence(turnover);
  const cisPence = cis.trim() === "" ? null : parseAmountToPence(cis);
  const valid =
    turnoverPence !== null &&
    turnoverPence > 0 &&
    cisPence !== null &&
    cisPence >= 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle>What were you paid, and how much tax was taken?</CardTitle>
        <CardDescription>
          The totals for the whole tax year, across every contractor. Your CIS
          statements are the place to check. Enter what you were paid BEFORE any
          deductions.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <span className="text-sm">Total paid before deductions</span>
          <Input
            inputMode="decimal"
            value={turnover}
            onChange={(e) => setTurnover(e.target.value)}
            placeholder="e.g. 32000"
          />
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-sm">CIS tax deducted</span>
          <Input
            inputMode="decimal"
            value={cis}
            onChange={(e) => setCis(e.target.value)}
            placeholder="e.g. 6400"
          />
        </div>
        {/* Static, never conditional and never an error state: zero is a real
            answer (gross-payment status), and a subbie who reads this as a
            validation failure will invent a figure instead. */}
        <p className="text-sm text-muted-foreground">
          If no CIS tax was taken off, enter 0.
        </p>
      </CardContent>
      <CardFooter className="justify-end">
        <Button
          disabled={!valid}
          onClick={() =>
            onAnswer({
              questionId,
              kind: "turnover_declared",
              turnoverPence: turnoverPence as number,
              cisDeductedPence: cisPence as number,
            })
          }
        >
          Continue
        </Button>
      </CardFooter>
    </Card>
  );
}

/**
 * How much of what they were paid was shown as materials on their CIS statements?
 *
 * THE SCREEN'S REAL JOB IS THE SENTENCE THAT SAYS WE DO NOT USE IT. Aaron ruled
 * on 2026-08-13 that a materials figure on a CIS voucher is not proof a cost was
 * incurred — a contractor may print one purely so tax is not stopped at source —
 * so it must never reduce profit, and the subbie has to be told their real spend
 * belongs somewhere else. Asking for the figure and then visibly setting it
 * aside communicates that far better than a sentence in the small print.
 *
 * Placed immediately after the turnover question because it is read off the SAME
 * statements; splitting them would make the subbie find the paperwork twice.
 */
function CisMaterialsDeclaredQuestion({
  questionId,
  onAnswer,
}: {
  questionId: string;
  onAnswer: (answer: AnswerDraft) => void;
}) {
  const [materials, setMaterials] = useState("");
  // Same negative-parsing caveat as TurnoverDeclaredQuestion: `parseAmountToPence`
  // reads "-50" and "(50)" as negative, and the API rejects those, so the button
  // stays disabled rather than the request 400ing on a figure the screen took.
  const materialsPence =
    materials.trim() === "" ? null : parseAmountToPence(materials);
  const valid = materialsPence !== null && materialsPence >= 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          How much of that was for materials, on your CIS statements?
        </CardTitle>
        <CardDescription>
          Your CIS statements may show a materials figure: the part your CIS tax
          was not charged on. Enter the total for the whole tax year.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <span className="text-sm">
            Materials shown on your CIS statements
          </span>
          <Input
            inputMode="decimal"
            value={materials}
            onChange={(e) => setMaterials(e.target.value)}
            placeholder="e.g. 4000"
          />
        </div>
        {/* THE POINT OF THE SCREEN. Static and never an error state — zero is a
            real answer, and a subbie who reads this as a validation failure
            will invent a figure. The second sentence is what stops someone
            assuming this figure already claimed their materials for them. */}
        <p className="text-sm text-muted-foreground">
          If your statements do not show any materials, enter 0. We do not treat
          this as a cost. It is not proof you paid for anything. What you
          actually spent at merchants is claimed from your own receipts and bank
          transactions instead.
        </p>
      </CardContent>
      <CardFooter className="justify-end">
        <Button
          disabled={!valid}
          onClick={() =>
            onAnswer({
              questionId,
              kind: "cis_materials_declared",
              materialsPence: materialsPence as number,
            })
          }
        >
          Continue
        </Button>
      </CardFooter>
    </Card>
  );
}

/**
 * Did they sell any previously-expensed kit this year?
 *
 * The INCOME half of the cash basis, and the only way it can ever be detected —
 * a sale is money IN, so `groupMoneyOut` never sees it, and turnover comes from
 * CIS statements. See config/disposal.ts.
 *
 * Two-step (No / Yes → amount) rather than a bare amount box, mirroring
 * MissingVehicleCostsQuestion: "no" must be an explicit answer, because an
 * empty box is indistinguishable from an unanswered question and would let the
 * case reach a final figure with the disposal silently missing.
 */
function DisposalProceedsQuestion({
  questionId,
  onAnswer,
}: {
  questionId: string;
  onAnswer: (answer: AnswerDraft) => void;
}) {
  const [sold, setSold] = useState<boolean | null>(null);
  const [amount, setAmount] = useState("");
  // `parseAmountToPence` reads "-50" and "(50)" as NEGATIVE, and proceeds
  // cannot be negative — disable rather than let the API 400 a figure the
  // screen appeared to accept.
  const proceedsPence =
    amount.trim() === "" ? null : parseAmountToPence(amount);
  const valid =
    sold === false ||
    (sold === true && proceedsPence !== null && proceedsPence > 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          Did you sell any tools, plant or equipment this year?
        </CardTitle>
        <CardDescription>
          If you claimed the cost of something when you bought it and have since
          sold it, what you sold it for counts as income. Only kit you used for
          work, not anything personal.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <SegmentedRadio
          aria-label="Did you sell any tools, plant or equipment this year?"
          value={sold === null ? null : sold ? "yes" : "no"}
          onValueChange={(value) => setSold(value === "yes")}
        >
          <SegmentedRadioItem value="no">No</SegmentedRadioItem>
          <SegmentedRadioItem value="yes">Yes</SegmentedRadioItem>
        </SegmentedRadio>
        {sold === true && (
          <div className="flex flex-col gap-1">
            <span className="text-sm">What did you sell it for, in total?</span>
            <Input
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="e.g. 450"
            />
          </div>
        )}
      </CardContent>
      <CardFooter className="justify-end">
        <Button
          disabled={!valid}
          onClick={() =>
            onAnswer({
              questionId,
              kind: "disposal_proceeds",
              // A "no" is stored as zero — a real answer, not an absence.
              proceedsPence: sold === true ? (proceedsPence as number) : 0,
            })
          }
        >
          Continue
        </Button>
      </CardFooter>
    </Card>
  );
}

function MissingVehicleCostsQuestion({
  question,
  onAnswer,
}: {
  question: Question & { kind: "missing_vehicle_costs" };
  onAnswer: (answer: AnswerDraft) => void;
}) {
  const questionId = question.id;
  const vehicleId = question.vehicle.id;
  const [hasCosts, setHasCosts] = useState<boolean | null>(null);
  const [amount, setAmount] = useState("");
  // `parseAmountToPence` reads "-50" and "(50)" as NEGATIVE — it exists to
  // parse bank statements, where a debit is printed both ways. The API rejects
  // a negative amount outright, so the button must be disabled rather than the
  // request 400ing on a figure the screen appeared to accept.
  const parsedPence = amount.trim() === "" ? null : parseAmountToPence(amount);
  const validAmount = parsedPence !== null && parsedPence >= 0;

  if (hasCosts === null) {
    return (
      <Card>
        <CardHeader>
          {/* Named, because a two-vehicle subbie sees this screen once per
              vehicle and an unlabelled "your vehicle" would make the second one
              look like a repeat of the first. */}
          <CardTitle>
            Anything missing for the {question.vehicle.label}?
          </CardTitle>
          {/*
           * "tell us and we'll add them" was once a promise this branch could
           * not keep — `additionalPence` was recorded and never became money,
           * because recompute was not built. It IS now: `computeExpenseComponents`
           * adds this figure on the ACTUALS branch, which is the only branch
           * that reaches this question, so the promise is now kept and the copy
           * says so again.
           */}
          <CardDescription>
            For a vehicle you use all year, tax, MOT and insurance should
            usually show up somewhere. If they&apos;re not in what we&apos;ve
            found, tell us the amount and we&apos;ll add it to your claim.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          <Button
            variant="outline"
            className="h-auto justify-start whitespace-normal py-2 text-left"
            onClick={() =>
              onAnswer({
                questionId,
                kind: "missing_vehicle_costs",
                vehicleId,
                additionalPence: null,
              })
            }
          >
            No, nothing missing
          </Button>
          <Button
            variant="outline"
            className="h-auto justify-start whitespace-normal py-2 text-left"
            onClick={() => setHasCosts(true)}
          >
            Yes, there&apos;s something missing
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>How much, in total?</CardTitle>
      </CardHeader>
      <CardContent>
        <Input
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="£"
        />
      </CardContent>
      <CardFooter className="justify-between">
        <Button variant="ghost" onClick={() => setHasCosts(null)}>
          Back
        </Button>
        <Button
          disabled={!validAmount}
          onClick={() =>
            onAnswer({
              questionId,
              kind: "missing_vehicle_costs",
              vehicleId,
              additionalPence: parsedPence,
            })
          }
        >
          Continue
        </Button>
      </CardFooter>
    </Card>
  );
}

function ConfirmQuestion({
  question,
  onAnswer,
}: {
  question: Question & { kind: "confirm_batch" | "confirm_group" };
  onAnswer: (answer: AnswerDraft) => void;
}) {
  const category = expenseCategoryById(question.category);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{question.group.exampleDescription}</CardTitle>
        <CardDescription>
          {formatPence(question.group.totalPence)}, {category?.label}.{" "}
          {question.reason}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {/* Above the answer buttons: Aaron's condition is that the subbie can
            inspect the individual payments BEFORE answering, not after. */}
        <GroupLines group={question.group} category={question.category} />
        <Button
          onClick={() =>
            onAnswer({
              questionId: question.id,
              kind: question.kind,
              accepted: true,
              // THE CATEGORY THE CUSTOMER ACTUALLY SAW, never null. `null` means
              // "no override" and `effectiveCategory` then falls back to whatever
              // the STORED proposal says today — but `questionId` is merchant-keyed,
              // so an answer survives a re-parse and `buildQuestions` never re-asks
              // an answered question. A force re-categorise that moves this merchant
              // to another category would therefore file the claim under something
              // the customer never saw, silently. Sending it explicitly also makes
              // the append-only live_question_answers row self-describing, which is
              // what the HMRC-enquiry backup pack needs of it: a row reading
              // `{accepted: true, category: null}` cannot say WHICH proposal was
              // accepted. A future "pick a different one" control simply sends a
              // different id here — the shape already carries it.
              category: question.category,
            })
          }
        >
          Yes, that&apos;s right
        </Button>
        <Button
          variant="outline"
          onClick={() =>
            onAnswer({
              questionId: question.id,
              kind: question.kind,
              accepted: false,
              // Recorded on the decline too, for the evidence half of the reason
              // above: the row must say which proposal was rejected. It changes no
              // claim — `accepted: false` excludes the group either way.
              category: question.category,
            })
          }
        >
          No, that&apos;s not a business cost
        </Button>
      </CardContent>
    </Card>
  );
}

function PlaceUnknownQuestion({
  question,
  onAnswer,
}: {
  question: Question & { kind: "place_unknown" };
  onAnswer: (answer: AnswerDraft) => void;
}) {
  const [category, setCategory] = useState<
    ExpenseCategoryId | typeof NOT_BUSINESS | ""
  >("");

  // A guard function rather than an inline ternary: the button is disabled
  // while category==="", but TS can't see that from the JSX prop alone, so
  // an early return here is what lets it narrow `category` down to
  // `ExpenseCategoryId | typeof NOT_BUSINESS` for the ternary below.
  function submit() {
    if (category === "") return;
    onAnswer({
      questionId: question.id,
      kind: "place_unknown",
      category: category === NOT_BUSINESS ? null : category,
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          What does {question.group.exampleDescription} sell?
        </CardTitle>
        <CardDescription>
          {formatPence(question.group.totalPence)} total. We couldn't work this
          one out from the statement alone.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {/* Above the picker: the subbie must be able to inspect the payments
            behind this merchant before naming what it sells. */}
        {/* null: naming the category IS this question, so there is nothing to
            show yet — see GroupLines' doc on why the prop is still required. */}
        <GroupLines group={question.group} category={null} />
        <select
          className={nativeSelectClass}
          value={category}
          onChange={(e) =>
            setCategory(
              e.target.value as ExpenseCategoryId | typeof NOT_BUSINESS | "",
            )
          }
        >
          <CategoryOptions notBusinessLabel="Not for the business" />
        </select>
      </CardContent>
      <CardFooter className="justify-end">
        <Button disabled={category === ""} onClick={submit}>
          Continue
        </Button>
      </CardFooter>
    </Card>
  );
}

/**
 * One personal merchant on its own screen.
 *
 * `buildSteps` routes every `personal_spend` into `PersonalSweep`, so this is
 * not normally reached — it exists because `SingleQuestion`'s `default` case is
 * a `never` exhaustiveness check, and because a blank screen is the failure mode
 * that check exists to prevent. `confirm_batch` sets the same precedent: always
 * swept, and still individually renderable.
 */
function PersonalSpendQuestion({
  question,
  onAnswer,
}: {
  question: Question & { kind: "personal_spend" };
  onAnswer: (answer: AnswerDraft) => void;
}) {
  const [category, setCategory] = useState<
    ExpenseCategoryId | typeof NOT_BUSINESS
  >(NOT_BUSINESS);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{question.group.exampleDescription}</CardTitle>
        <CardDescription>
          {/* Literal apostrophe, not &apos; — this text node opens with a
              space right after {question.reason} and spans multiple lines,
              which is the exact shape Turbopack/SWC eats the leading space
              on (see test/jsx-entity-whitespace.test.ts). */}
          {formatPence(question.group.totalPence)}. {question.reason} We haven't
          claimed this one. If it was for the business, tell us what it was.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <GroupLines group={question.group} category={null} />
        <select
          className={nativeSelectClass}
          value={category}
          onChange={(e) =>
            setCategory(
              e.target.value as ExpenseCategoryId | typeof NOT_BUSINESS,
            )
          }
        >
          <option value={NOT_BUSINESS}>Leave it out</option>
          {TRANSACTION_CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>
              Actually, this was {c.label.toLowerCase()}
            </option>
          ))}
        </select>
      </CardContent>
      <CardFooter className="justify-end">
        <Button
          onClick={() =>
            onAnswer({
              questionId: question.id,
              kind: "personal_spend",
              category: category === NOT_BUSINESS ? null : category,
            })
          }
        >
          Continue
        </Button>
      </CardFooter>
    </Card>
  );
}

function CashWithdrawalQuestion({
  question,
  onAnswer,
}: {
  question: Question & { kind: "cash_withdrawal" };
  onAnswer: (answer: AnswerDraft) => void;
}) {
  const [category, setCategory] = useState<
    ExpenseCategoryId | typeof NOT_BUSINESS | ""
  >("");
  const [amount, setAmount] = useState("");
  const isBusiness = category !== "" && category !== NOT_BUSINESS;
  // Negative-aware for the same reason as MissingVehicleCostsQuestion above:
  // parseAmountToPence accepts "-50" and "(50)", the API does not.
  const parsedPence = amount.trim() === "" ? null : parseAmountToPence(amount);
  const validAmount = parsedPence !== null && parsedPence >= 0;
  const valid = category === NOT_BUSINESS || (isBusiness && validAmount);

  function submit() {
    if (category === NOT_BUSINESS) {
      // No document backs a cash withdrawal, and the customer has just said
      // none of it was business — spentPence 0, not the withdrawal total.
      onAnswer({
        questionId: question.id,
        kind: "cash_withdrawal",
        category: null,
        spentPence: 0,
      });
      return;
    }
    if (isBusiness && parsedPence !== null && parsedPence >= 0) {
      onAnswer({
        questionId: question.id,
        kind: "cash_withdrawal",
        category,
        spentPence: parsedPence,
      });
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          What was the {formatPence(question.group.totalPence)} cash withdrawal
          for?
        </CardTitle>
        <CardDescription>
          A statement only shows cash leaving the account, never what it was
          spent on.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {/* Above the picker: the subbie can inspect the withdrawals behind
            this total before saying what they were for. */}
        {/* null: a cash withdrawal has no category until they say what it was
            spent on, which is precisely what this question asks. */}
        <GroupLines group={question.group} category={null} />
        <select
          className={nativeSelectClass}
          value={category}
          onChange={(e) =>
            setCategory(
              e.target.value as ExpenseCategoryId | typeof NOT_BUSINESS | "",
            )
          }
        >
          <CategoryOptions notBusinessLabel="None of it was for the business" />
        </select>
        {isBusiness && (
          <Input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="How much of it, in £?"
          />
        )}
      </CardContent>
      <CardFooter className="justify-end">
        <Button disabled={!valid} onClick={submit}>
          Continue
        </Button>
      </CardFooter>
    </Card>
  );
}

function ApportionmentQuestion({
  question,
  onAnswer,
}: {
  question: Question & { kind: "apportionment" };
  onAnswer: (answer: AnswerDraft) => void;
}) {
  // NEVER prefilled — see the module doc and PHONE_PRIVATE_USE_GUIDANCE's own
  // comment. A default value here is the exact thing "software, not agents"
  // forbids: it turns Aaron's guidance into an apportionment we chose.
  const [percent, setPercent] = useState("");
  const category = expenseCategoryById(question.category);
  const parsed = percent.trim() === "" ? null : Number(percent);
  const valid =
    parsed !== null && Number.isFinite(parsed) && parsed >= 0 && parsed <= 100;

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          How much of {question.group.exampleDescription} is personal use?
        </CardTitle>
        <CardDescription>
          {category?.label}, {formatPence(question.group.totalPence)} total.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {/* Above the percentage input: the subbie must be able to inspect the
            payments before naming a private-use split for them. */}
        <GroupLines group={question.group} category={question.category} />
        {question.category === "phone_and_internet" && (
          <p className="text-sm text-muted-foreground">
            {PHONE_PRIVATE_USE_GUIDANCE}
          </p>
        )}
        <Input
          type="number"
          inputMode="numeric"
          min={0}
          max={100}
          value={percent}
          onChange={(e) => setPercent(e.target.value)}
          placeholder="%"
        />
      </CardContent>
      <CardFooter className="justify-end">
        <Button
          disabled={!valid}
          onClick={() =>
            onAnswer({
              questionId: question.id,
              kind: "apportionment",
              privateUsePercent: parsed as number,
            })
          }
        >
          Continue
        </Button>
      </CardFooter>
    </Card>
  );
}

/**
 * What share of THIS vehicle's use is private, asked once per ACTUALS vehicle
 * (car or van — see the `Question` union's doc on why a van is asked too).
 *
 * Named with the vehicle's own label so a two-vehicle subbie always knows
 * which one is being asked about, and framed as the PRIVATE share (the rest
 * is business use) rather than a business-use share — the two are trivially
 * confusable and inverting one silently claims the private portion instead.
 *
 * NEVER prefilled, and — unlike the phone apportionment above — NO suggested
 * typical figure either: there is no Aaron-approved typical split for a
 * vehicle the way there is for a phone, so any figure this screen suggested
 * would be one we invented, not one he signed off.
 */
function VehiclePrivateUseQuestion({
  question,
  onAnswer,
}: {
  question: Question & { kind: "vehicle_private_use" };
  onAnswer: (answer: AnswerDraft) => void;
}) {
  const [percent, setPercent] = useState("");
  const parsed = percent.trim() === "" ? null : Number(percent);
  const valid =
    parsed !== null && Number.isFinite(parsed) && parsed >= 0 && parsed <= 100;

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          What share of the {question.vehicle.label} is personal use, not work?
        </CardTitle>
        <CardDescription>
          The rest counts as business use. This one figure applies to both the
          vehicle&apos;s running costs and, if it&apos;s a car, its capital
          allowance.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Input
          type="number"
          inputMode="numeric"
          min={0}
          max={100}
          value={percent}
          onChange={(e) => setPercent(e.target.value)}
          placeholder="%"
        />
      </CardContent>
      <CardFooter className="justify-end">
        <Button
          disabled={!valid}
          onClick={() =>
            onAnswer({
              questionId: question.id,
              kind: "vehicle_private_use",
              vehicleId: question.vehicle.id,
              privateUsePercent: parsed as number,
            })
          }
        >
          Continue
        </Button>
      </CardFooter>
    </Card>
  );
}

/**
 * Was this car bought during the tax year, and for how much.
 *
 * NOTHING PRE-SELECTED: most subbies did not buy their car this year, which is
 * exactly what makes "No" a tempting default — and a false declaration for
 * the ones who did buy one. The cost field is revealed ONLY on "Yes" and the
 * answer posts `costPence: null` on "No" — the route 400s on a cost attached
 * to "No" and on a missing cost attached to "Yes" (see `Answer`'s doc on
 * `vehicle_acquisition`), so this screen must not be able to produce either.
 *
 * THE COST FIELD MEANS THE CASH PRICE OF THE CAR, and the wording is the only
 * thing that enforces it — nothing downstream can separate a cash price from a
 * total payable once a single figure has been typed. Aaron, 2026-08-18: a
 * hire-purchase car can qualify for the allowance "but we shouldn't include the
 * finance/interest element as the cost of the car". This label used to ask "how
 * much did you pay for it, in total?", which invited an HP or PCP customer to
 * add up their monthly payments; `computeCapitalAllowances` uses this figure
 * directly as the allowance base, so on a new electric car at 100% every pound
 * of interest became a deduction on a return the subbie signs and posts.
 */
function VehicleAcquisitionQuestion({
  question,
  onAnswer,
}: {
  question: Question & { kind: "vehicle_acquisition" };
  onAnswer: (answer: AnswerDraft) => void;
}) {
  const [acquired, setAcquired] = useState<boolean | null>(null);
  const [cost, setCost] = useState("");
  // `parseAmountToPence` reads "-50" and "(50)" as NEGATIVE — same guard as
  // MissingVehicleCostsQuestion above: disable rather than let the API 400 a
  // figure the screen appeared to accept.
  const costPence = cost.trim() === "" ? null : parseAmountToPence(cost);
  const validCost = costPence !== null && costPence >= 0;
  const valid = acquired === false || (acquired === true && validCost);

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          Did you buy the {question.vehicle.label} during the tax year?
        </CardTitle>
        <CardDescription>
          Only say yes if you bought it in this tax year, not a year you&apos;ve
          already claimed for.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <SegmentedRadio
          aria-label={`Did you buy the ${question.vehicle.label} during the tax year?`}
          value={acquired === null ? null : acquired ? "yes" : "no"}
          onValueChange={(value) => setAcquired(value === "yes")}
        >
          <SegmentedRadioItem value="no">No</SegmentedRadioItem>
          <SegmentedRadioItem value="yes">Yes</SegmentedRadioItem>
        </SegmentedRadio>
        {acquired === true && (
          <div className="flex flex-col gap-1">
            <label htmlFor="vehicle-acquisition-cost" className="text-sm">
              How much did the car itself cost?
            </label>
            <p className="text-sm text-muted-foreground">
              The price of the car on its own. If you&apos;re paying for it
              monthly, don&apos;t include interest or fees, just the price of
              the car.
            </p>
            <Input
              id="vehicle-acquisition-cost"
              inputMode="decimal"
              value={cost}
              onChange={(e) => setCost(e.target.value)}
              placeholder="e.g. 12500"
            />
          </div>
        )}
      </CardContent>
      <CardFooter className="justify-end">
        <Button
          disabled={!valid}
          onClick={() =>
            onAnswer({
              questionId: question.id,
              kind: "vehicle_acquisition",
              vehicleId: question.vehicle.id,
              acquiredInTaxYear: acquired === true,
              // Null EXACTLY when not bought this year — see the doc above.
              costPence: acquired === true ? (costPence as number) : null,
            })
          }
        >
          Continue
        </Button>
      </CardFooter>
    </Card>
  );
}

/**
 * The car's CO2 figure, which picks the capital-allowance band and therefore
 * the rate — only ever reached once `vehicle_acquisition` says the car was
 * bought this year (`buildQuestions` gates it, same shape as
 * `use_of_home_months` on `use_of_home_hours`).
 *
 * No default: the band turns on this exact figure, so inventing one would
 * silently pick the wrong rate. The hint points at the V5C log book because
 * that is where a UK driver actually finds it.
 */
function VehicleCo2Question({
  question,
  onAnswer,
}: {
  question: Question & { kind: "vehicle_co2" };
  onAnswer: (answer: AnswerDraft) => void;
}) {
  const [co2, setCo2] = useState("");
  const parsed = co2.trim() === "" ? null : Number(co2);
  const valid = parsed !== null && Number.isFinite(parsed) && parsed >= 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          What&apos;s the {question.vehicle.label}&apos;s CO2 figure?
        </CardTitle>
        <CardDescription>
          In grams per kilometre (g/km). You&apos;ll find it on the car&apos;s
          V5C log book.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Input
          type="number"
          inputMode="numeric"
          min={0}
          value={co2}
          onChange={(e) => setCo2(e.target.value)}
          placeholder="e.g. 120"
        />
      </CardContent>
      <CardFooter className="justify-end">
        <Button
          disabled={!valid}
          onClick={() =>
            onAnswer({
              questionId: question.id,
              kind: "vehicle_co2",
              vehicleId: question.vehicle.id,
              co2GramsPerKm: parsed as number,
            })
          }
        >
          Continue
        </Button>
      </CardFooter>
    </Card>
  );
}

/**
 * Was the car new and unused when bought — the condition on the 100% first-year
 * zero-emission allowance.
 *
 * Aaron, 2026-08-18: "The 100% allowance is for a qualifying new and unused
 * zero-emission/electric car. A second-hand electric car goes into the main pool
 * at 18% for this 2025/26 return."
 *
 * ONLY REACHED FOR A ZERO-EMISSION CAR (see questionsFor), because it is the only
 * case where the answer changes the figure — and there it changes it by 5.5x.
 *
 * TWO EXPLICIT BUTTONS, NO DEFAULT SELECTION, and no "not sure" option. An
 * unanswered question is already represented by this question still being
 * outstanding, which withholds the allowance; offering a third choice would give
 * the same state two encodings, and the one that looks like an answer would
 * eventually be treated as a decided No.
 */
function VehicleNewAndUnusedQuestion({
  question,
  onAnswer,
}: {
  question: Question & { kind: "vehicle_new_and_unused" };
  onAnswer: (answer: AnswerDraft) => void;
}) {
  const answer = (newAndUnused: boolean) =>
    onAnswer({
      questionId: question.id,
      kind: "vehicle_new_and_unused",
      vehicleId: question.vehicle.id,
      newAndUnused,
    });

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          Was the {question.vehicle.label} new and unused when you bought it?
        </CardTitle>
        <CardDescription>
          The full 100% allowance for an electric car is only for cars bought
          new and unused. A second-hand electric car still gets relief, just a
          smaller amount spread over time.
        </CardDescription>
      </CardHeader>
      <CardFooter className="justify-end gap-2">
        <Button variant="outline" onClick={() => answer(false)}>
          It was second-hand
        </Button>
        <Button onClick={() => answer(true)}>It was brand new</Button>
      </CardFooter>
    </Card>
  );
}

/**
 * How the car was paid for.
 *
 * FIVE OPTIONS, because Aaron rejected the boolean (2026-08-18): "I wouldn't make
 * 'do you own it outright?' the test because that would be too restrictive. Hire
 * purchase can qualify for capital allowances even though legal ownership has not
 * yet passed."
 *
 * "I'm not sure" IS AN OFFERED ANSWER HERE, unlike on the new-and-unused question,
 * and the difference is deliberate. There, not knowing is indistinguishable from
 * not having answered, so the absence carries the meaning. Here, "not sure" is a
 * real thing to tell us — it routes to the same human review as PCP — and a subbie
 * who cannot name their agreement type would otherwise guess.
 */
function VehicleFinanceTypeQuestion({
  question,
  onAnswer,
}: {
  question: Question & { kind: "vehicle_finance_type" };
  onAnswer: (answer: AnswerDraft) => void;
}) {
  const options: readonly { value: VehicleFinanceType; label: string }[] = [
    { value: "outright", label: "I bought it outright" },
    {
      value: "hire_purchase",
      label: "Hire purchase or finance where I will or may own it at the end",
    },
    { value: "pcp", label: "Personal Contract Purchase (PCP)" },
    { value: "lease", label: "A lease or contract hire" },
    { value: "not_sure", label: "I'm not sure" },
  ];

  return (
    <Card>
      <CardHeader>
        <CardTitle>How did you pay for the {question.vehicle.label}?</CardTitle>
        <CardDescription>
          Different agreements are treated differently for tax, and some need a
          person to look at the paperwork. If you are not sure, say so. It is
          better than guessing.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {options.map((o) => (
          <Button
            key={o.value}
            variant="outline"
            className="h-auto justify-start whitespace-normal py-3 text-left"
            onClick={() =>
              onAnswer({
                questionId: question.id,
                kind: "vehicle_finance_type",
                vehicleId: question.vehicle.id,
                financeType: o.value,
              })
            }
          >
            {o.label}
          </Button>
        ))}
      </CardContent>
    </Card>
  );
}

/**
 * The one question that lifts the PCP holding pen.
 *
 * WHY THIS IS A FAIR QUESTION TO ASK A SUBBIE, when "is it a PCP?" was not: this
 * asks about a documented feature of their own agreement — can they keep the car
 * — rather than asking them to classify it. Aaron declined to treat the
 * customer's LABEL as the answer (2026-08-18) and his own category line draws at
 * "will or may become the owner", so this is the substance behind the label.
 *
 * "I can't tell" is a first-class option, not a fallback. Guessing here moves the
 * largest deduction this product can produce, so an unsure answer keeps the car held
 * for a person — which is strictly better than a confident wrong one.
 */
function VehicleFinanceOwnerOptionQuestion({
  question,
  onAnswer,
}: {
  question: Question & { kind: "vehicle_finance_owner_option" };
  onAnswer: (answer: AnswerDraft) => void;
}) {
  const options: readonly { value: VehicleOwnerOption; label: string }[] = [
    {
      value: "yes",
      label: "Yes, I can keep it, usually by making a final payment",
    },
    { value: "no", label: "No, the car goes back at the end" },
    { value: "unsure", label: "I can't tell from my agreement" },
  ];

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          At the end of the agreement, can you keep the {question.vehicle.label}
          ?
        </CardTitle>
        <CardDescription>
          It is on your agreement, often as an optional final payment or a
          purchase option. This is the one thing that decides how your car is
          treated, so if you cannot find it, say so and we will look at the
          paperwork with you.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {options.map((o) => (
          <Button
            key={o.value}
            variant="outline"
            className="h-auto justify-start whitespace-normal py-3 text-left"
            onClick={() =>
              onAnswer({
                questionId: question.id,
                kind: "vehicle_finance_owner_option",
                vehicleId: question.vehicle.id,
                ownerOption: o.value,
              })
            }
          >
            {o.label}
          </Button>
        ))}
      </CardContent>
    </Card>
  );
}

/**
 * WHAT they sold, asked only when they sold something.
 *
 * Aaron's exception to box 10 (2026-08-21): a car is relieved through the capital
 * allowance boxes, never box 20, so taxing its proceeds as other business income
 * while the allowance side goes unadjusted produces a wrong return that adds up.
 *
 * ⚠️ A VAN BELONGS ON THE LEFT-HAND OPTION, with the tools. Under the cash basis a
 * van's purchase was an ordinary expense, so its sale really is box 10 income — only
 * a car is different. The copy says "van" explicitly for that reason: a customer
 * reading the second option as "any vehicle" would withhold a disposal that should
 * be declared, and nothing downstream could detect it.
 */
function DisposalAssetKindQuestion({
  question,
  onAnswer,
}: {
  question: Question & { kind: "disposal_asset_kind" };
  onAnswer: (answer: AnswerDraft) => void;
}) {
  const options: readonly { value: DisposalAssetKind; label: string }[] = [
    {
      value: "expensed_kit",
      label: "Tools, plant, equipment or a van",
    },
    {
      value: "capital_allowance_asset",
      label: "A car, or something else I claim a capital allowance on",
    },
  ];

  return (
    <Card>
      <CardHeader>
        <CardTitle>What did you sell?</CardTitle>
        <CardDescription>
          A car is treated differently from everything else: its cost comes off
          your tax through a capital allowance rather than as an expense, so
          selling one has to be worked out against that allowance. If a car was
          part of it, pick the second option and we will handle it separately.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {options.map((o) => (
          <Button
            key={o.value}
            variant="outline"
            className="h-auto justify-start whitespace-normal py-3 text-left"
            onClick={() =>
              onAnswer({
                questionId: question.id,
                kind: "disposal_asset_kind",
                assetKind: o.value,
              })
            }
          >
            {o.label}
          </Button>
        ))}
      </CardContent>
    </Card>
  );
}

export interface LiveQuestionsFlowProps {
  /**
   * How this caller proves it may write to the case — a signed-in session
   * carrying its claimed lead, or the case's upload token.
   *
   * ⚠️ THIS COMPONENT'S OWN CLAIM, exactly like the request body it becomes.
   * The route re-derives and checks ownership before writing anything; this
   * component is display only, and passing the wrong value here can only ever
   * produce a 404, never a write to someone else's case.
   */
  ownership: AnswerOwnership;
  /**
   * The outstanding set as derived server-side for the current render. Named
   * "initial" for the first paint only — every saved answer triggers a
   * `router.refresh()` and this prop arrives re-derived.
   */
  initialQuestions: readonly Question[];
}

/**
 * Client bridge between the pure `QuestionRunner` above and
 * `POST /api/dashboard/answers`.
 *
 * TWO jobs, and the second one is load-bearing: fire the POST, then RE-DERIVE.
 * `buildQuestions` is a pure function of (proposals, answers, lock) and the set
 * genuinely changes as answers land — `apportionment` does not exist until its
 * confirm answer has been given. Without the `router.refresh()` below, that
 * question could never appear in the session that created it: the customer
 * accepted a phone bill, saw "Nothing left to answer right now", and if they
 * never came back the claim was applied at 100%. The page is `force-dynamic`,
 * so the refresh re-runs `buildQuestions` server-side and hands the runner a
 * new `initialQuestions` (which resets its step index — see QuestionRunner).
 *
 * A failed save does NOT advance. `buildQuestions` is resumable, so an unsaved
 * answer is asked again next visit — but skipping ahead on the strength of an
 * answer that was never recorded shows the customer progress they did not make.
 *
 * `ownership` is this component's own CLAIM, exactly like the request body the
 * API route receives — the route is what actually re-derives and checks
 * ownership before writing anything; this component is display only.
 */
export function LiveQuestionsFlow({
  ownership,
  initialQuestions,
}: LiveQuestionsFlowProps) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  async function handleAnswer(answer: AnswerDraft): Promise<boolean> {
    setError(null);
    try {
      const res = await fetch("/api/dashboard/answers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ownership, answer }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        setError(saveErrorFor(data?.error));
        return false;
      }
    } catch {
      setError(
        "Network error. Please try again, or come back later and we'll ask again.",
      );
      return false;
    }
    router.refresh();
    return true;
  }

  return (
    <div className="flex flex-col gap-3">
      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}
      <QuestionRunner questions={initialQuestions} onAnswer={handleAnswer} />
    </div>
  );
}

/**
 * Why an answer could not be saved, in the customer's terms.
 *
 * ONE CODE NEEDS ITS OWN WORDING and it is the reason this function exists.
 * `method_locked` is a 409 from `POST /api/dashboard/answers`: HMRC's rule is that
 * once flat rates are used for a vehicle they must go on being used, so the route
 * refuses a DIFFERENT method for a vehicle already claimed for. The generic message
 * told the customer to try again — advice that can never work, on the one failure
 * that is a rule rather than a fault. It became reachable the moment going back was
 * possible at all, which is why it is fixed here rather than left for later.
 */
function saveErrorFor(code: string | undefined): string {
  if (code === "method_locked") {
    return "HMRC fixes how a vehicle's costs are worked out the first time you claim for it, so that choice can't be changed here. Get in touch if you picked the wrong one and we'll sort it.";
  }
  return "We couldn't save that answer. Please try again, or come back later and we'll ask again.";
}

function BatchSweep({
  questions,
  onAnswer,
  onDone,
  initialChecked,
}: {
  questions: readonly Question[];
  onAnswer: (answer: AnswerDraft) => Promise<boolean>;
  /** Called with the answers actually submitted, so the runner can record them. */
  onDone: (answers: readonly AnswerDraft[]) => void;
  /**
   * What was ticked last time, when this screen is being re-answered.
   *
   * REQUIRED for a second pass, not a nicety: the default below is all-accepted,
   * so an unseeded re-open would silently re-accept a row the customer had
   * unticked — the one direction this flow must never drift in.
   */
  initialChecked?: Record<string, boolean>;
}) {
  // Default to accepted: these are the categoriser's HIGH-confidence matches
  // (lib/expense-categorize/types.ts's ConfidenceBand), and batching them at
  // all is the whole point — a customer unchecks the rare one they disagree
  // with rather than re-affirming every single one individually. Clicking
  // "Confirm and continue" below is still the explicit act of agreement, so
  // this default is not the same kind of thing PHONE_PRIVATE_USE_GUIDANCE's
  // no-prefill rule forbids: that rule is about inventing a REGULATED FIGURE
  // on the customer's behalf, not about a checklist's starting state for a
  // yes/no the customer must still actively submit.
  const [checked, setChecked] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(
      questions.map((q) => [q.id, initialChecked?.[q.id] ?? true]),
    ),
  );

  async function submit() {
    // ONE row per merchant group, never one row for the whole screen — losing
    // this would make question_id non-derivable per merchant (see
    // lib/live-questions/types.ts's questionId) and leave the backup pack
    // unable to say which merchant was actually confirmed.
    //
    // Built before saving so the same objects can be handed to `onDone`: the
    // runner records them for the Back path, and re-deriving them there would be
    // a second copy of this mapping, free to disagree with this one.
    const answers = questions
      // A type-predicate filter, not a bare boolean one: the answer now carries
      // the question's own `category`, which only exists on the confirm kinds.
      .filter(
        (q): q is Question & { kind: "confirm_batch" } =>
          q.kind === "confirm_batch",
      )
      .map(
        (q): AnswerDraft => ({
          questionId: q.id,
          kind: "confirm_batch",
          accepted: checked[q.id] ?? false,
          // The proposed category, never null — see ConfirmQuestion above for
          // why. This screen is where the confirm_batch answers a real customer
          // gives are actually produced, so it is the one that most needs the
          // row to record which proposal they were shown.
          category: q.category,
        }),
      );

    const saved = await Promise.all(answers.map((answer) => onAnswer(answer)));
    // Leave the sweep on screen if ANY row failed to save — the ones that did
    // save drop out of the re-derived set anyway, so the customer is re-asked
    // only about what genuinely was not recorded.
    if (saved.every(Boolean)) onDone(answers);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {questions.length} quick one{questions.length === 1 ? "" : "s"} to
          confirm
        </CardTitle>
        <CardDescription>
          We&apos;re confident about these. Check they look right, and uncheck
          any that aren&apos;t.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {questions.map((q) => {
          if (q.kind !== "confirm_batch") return null;
          const category = expenseCategoryById(q.category);
          return (
            // A plain `<div>`, not a `<label>`: Base UI's Checkbox is a
            // button with role="checkbox", not a native `<input>`, so there
            // is no form control a `<label for>` could actually bind to —
            // the checkbox's own accessible name/role already carries this
            // row's semantics.
            <div key={q.id} className="flex items-start gap-3 text-sm">
              <Checkbox
                checked={checked[q.id] ?? false}
                onCheckedChange={(v) =>
                  setChecked((prev) => ({ ...prev, [q.id]: v === true }))
                }
                className="mt-0.5"
              />
              {/* A `<div>`, not a `<span>`: GroupLines renders a `<div>`
                  containing a `<ul>`, which is invalid inside phrasing
                  content. `min-w-0` is what lets this row's text (and
                  GroupLines' own long narratives) wrap instead of forcing the
                  row wider than the viewport. */}
              <div className="min-w-0 flex-1">
                <span className="font-medium">
                  {q.group.exampleDescription}
                </span>
                {": "}
                {formatPence(q.group.totalPence)}, {category?.label}
                {/* Per row: one click on "Confirm and continue" accepts every
                    row, so each one needs its own way to be inspected. */}
                <GroupLines group={q.group} category={q.category} />
              </div>
            </div>
          );
        })}
      </CardContent>
      <CardFooter className="justify-end">
        <Button
          onClick={() => {
            void submit();
          }}
        >
          Confirm and continue
        </Button>
      </CardFooter>
    </Card>
  );
}

/**
 * The merchants we read as private or household spending, all on one screen.
 *
 * INVERTED FROM `BatchSweep`, deliberately. That screen defaults to accepted
 * because its rows are the classifier's high-confidence matches; this one
 * defaults to LEFT OUT, because these rows are spend we are proposing to
 * exclude. A skimmed screen therefore excludes — the safe direction, and the
 * whole reason this flow exists: the classifier used to offer a gym membership
 * as an allowable expense that a customer had to actively reject.
 *
 * ONE `<select>` per row rather than a checkbox that reveals a picker: it is a
 * single control, always in a submittable state, and its default IS the answer
 * we expect. Options come from the shared `TRANSACTION_CATEGORIES`, so
 * `use_of_home` is excluded here exactly as it is on `PlaceUnknownQuestion`.
 */
function PersonalSweep({
  questions,
  onAnswer,
  onDone,
  initialChoice,
}: {
  questions: readonly Question[];
  onAnswer: (answer: AnswerDraft) => Promise<boolean>;
  /** Called with the answers actually submitted, so the runner can record them. */
  onDone: (answers: readonly AnswerDraft[]) => void;
  /** What was picked last time, when this screen is being re-answered. */
  initialChoice?: Record<string, ExpenseCategoryId | typeof NOT_BUSINESS>;
}) {
  // Keyed by question id. `NOT_BUSINESS` is the default and means "leave it
  // out" — the answer an untouched screen submits.
  const [choice, setChoice] = useState<
    Record<string, ExpenseCategoryId | typeof NOT_BUSINESS>
  >(() =>
    Object.fromEntries(
      questions.map((q) => [q.id, initialChoice?.[q.id] ?? NOT_BUSINESS]),
    ),
  );

  async function submit() {
    // ONE row per merchant group, never one for the whole screen — same rule as
    // BatchSweep, so question_id stays derivable per merchant for the backup pack.
    // Built before saving for the same reason as BatchSweep's: `onDone` hands the
    // very objects that were saved to the runner's Back path.
    const answers = questions
      .filter(
        (q): q is Question & { kind: "personal_spend" } =>
          q.kind === "personal_spend",
      )
      .map((q): AnswerDraft => {
        const picked = choice[q.id] ?? NOT_BUSINESS;
        return {
          questionId: q.id,
          kind: "personal_spend",
          category: picked === NOT_BUSINESS ? null : picked,
        };
      });

    const saved = await Promise.all(answers.map((answer) => onAnswer(answer)));
    // Same as BatchSweep: stay on screen if any row failed to save. The saved
    // ones drop out of the re-derived set, so only genuine failures are re-asked.
    if (saved.every(Boolean)) onDone(answers);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{questions.length} we&apos;ve left out</CardTitle>
        <CardDescription>
          These look like personal spending rather than work costs, so we
          haven&apos;t claimed them. If any of them were for the business, pick
          what they were.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {questions.map((q) => {
          if (q.kind !== "personal_spend") return null;
          return (
            <div key={q.id} className="flex flex-col gap-1.5 text-sm">
              <div className="min-w-0">
                <span className="font-medium">
                  {q.group.exampleDescription}
                </span>
                {": "}
                {formatPence(q.group.totalPence)}. {q.reason}
                {/* Per row: one press submits every row, so each needs its own
                    way to be inspected before that. */}
                {/* null: we are proposing NOT to classify this at all, so there
                    is no category to show — GroupLines renders "Not yet
                    classified" rather than a blank cell. */}
                <GroupLines group={q.group} category={null} />
              </div>
              <select
                className={nativeSelectClass}
                value={choice[q.id] ?? NOT_BUSINESS}
                // One select per merchant with no visible label of its own (the
                // merchant name sits in the paragraph above, not associated with
                // the control) — fine with a single trigger, ambiguous here where
                // several rows each carry one. Same fix as GroupLines' trigger
                // aria-label: a screen-reader user hearing N identical "combobox,
                // Leave it out" controls otherwise has no way to tell them apart
                // on the one screen where the wrong choice moves real money.
                aria-label={`How should we treat ${q.group.exampleDescription}?`}
                onChange={(e) =>
                  setChoice((prev) => ({
                    ...prev,
                    [q.id]: e.target.value as
                      | ExpenseCategoryId
                      | typeof NOT_BUSINESS,
                  }))
                }
              >
                {/* No disabled placeholder, unlike CategoryOptions: the default
                    here is a real answer, not an empty state to be filled in. */}
                <option value={NOT_BUSINESS}>Leave it out</option>
                {TRANSACTION_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    Actually, this was {c.label.toLowerCase()}
                  </option>
                ))}
              </select>
            </div>
          );
        })}
      </CardContent>
      <CardFooter className="justify-end">
        <Button
          onClick={() => {
            void submit();
          }}
        >
          Continue
        </Button>
      </CardFooter>
    </Card>
  );
}
