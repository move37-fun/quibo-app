import type { Disposition } from "@/lib/dispositions/store";
import type { Proposal } from "@/lib/expense-categorize/types";
import type { Vehicle } from "@/lib/live-questions/method-lock";
import { replaceability } from "./describe-answer";
import type { MethodLock } from "./method-lock";
import { buildQuestions } from "./questions";
import type { Answer, Question, QuestionKind } from "./types";

/**
 * The answers a customer may still change once every question has been answered.
 *
 * WHY THIS EXISTS. Item 16 of the staging sign-off gave the question flow a Back
 * button, and that covers the flow WHILE questions remain. It does nothing for the
 * moment the complaint was actually about: "It is frustrating for users to reach the
 * final screen and be unable to edit earlier answers." The last answer empties the
 * outstanding set, the page swaps the runner for the authorisation summary, and the
 * runner — along with the Back path it held in component state — unmounts. This is
 * the server-side equivalent of that history, derived rather than remembered, so it
 * survives a reload, a new device, and coming back a week later.
 *
 * ⚠️ THE QUESTION OBJECTS ARE NOT RECONSTRUCTED, AND THAT IS THE WHOLE DESIGN.
 * The obvious implementation is to read each stored answer's `kind` and rebuild a
 * `Question` from it — which works for the six case-level kinds whose question is
 * nothing but `{ id, kind }`, and quietly goes wrong for every other one: a
 * `confirm_group` question carries the merchant `group` and the proposed `category`,
 * a vehicle question carries the `Vehicle`, and hand-assembling those means a second
 * implementation of `buildQuestions`' shape rules, free to disagree with the first.
 *
 * So instead each answer is probed against the REAL deriver: re-run
 * `buildQuestions` with that one answer removed, and take back whatever question it
 * asks for that id. Three properties fall out, and all three matter:
 *
 *  1. The question is authentic — the same object the flow would have rendered.
 *  2. An answer the deriver would NO LONGER ASK is not offered. A confirm answer
 *     whose merchant has since dropped out of the batch, or a vehicle question for a
 *     vehicle no longer on the roster, simply does not come back, so the screen
 *     cannot offer an edit that would write a row nothing reads.
 *  3. It stays correct as the flow grows. A question kind added to `buildQuestions`
 *     becomes editable with no change here.
 *
 * The cost is one `buildQuestions` call per answer. It is a pure function over data
 * already in memory and a real case holds tens of answers, not thousands — and the
 * alternative is a duplicate of its rules, which costs correctness rather than
 * microseconds.
 *
 * REPLACEABILITY IS REUSED, NOT RE-DECIDED. `replaceability` (item 16) already names
 * the two answers that must never be offered for editing — `motor_method`, because
 * HMRC fixes a vehicle's method on first use and the route 409s a change, and
 * `vehicle_roster`, because an entry with no id mints a vehicle row. They are
 * filtered out here by that same rule, so the two surfaces can never disagree about
 * what is editable.
 */
export interface EditableAnswer {
  /** The question as `buildQuestions` would ask it — never hand-assembled. */
  question: Question;
  /** What the customer said. Latest-per-question, as the store returns it. */
  answer: Answer;
}

/**
 * Presentation order.
 *
 * The case-level figures come first because they are what item 16 called "previously
 * entered figures" and what someone reaching this screen is most likely looking for.
 * Everything else follows in this order, with an unlisted kind last — a new kind
 * appears at the bottom rather than vanishing.
 */
const KIND_ORDER: readonly QuestionKind[] = [
  "turnover_declared",
  "cis_materials_declared",
  "use_of_home_hours",
  "use_of_home_months",
  "disposal_proceeds",
  "disposal_asset_kind",
  "confirm_batch",
  "confirm_group",
  "personal_spend",
  "place_unknown",
  "cash_withdrawal",
  "apportionment",
  "vehicle_attribution",
  "vehicle_private_use",
  "missing_vehicle_costs",
  "vehicle_acquisition",
  "vehicle_co2",
  "vehicle_new_and_unused",
  "vehicle_finance_type",
  "vehicle_finance_owner_option",
];

const rank = (kind: QuestionKind): number => {
  const at = KIND_ORDER.indexOf(kind);
  return at === -1 ? KIND_ORDER.length : at;
};

export function editableAnswers(input: {
  proposals: readonly Proposal[];
  answers: readonly Answer[];
  locks?: readonly MethodLock[];
  knownVehicles?: readonly Vehicle[];
  /**
   * This lead's per-line decisions. Threaded because the probe below asks
   * `buildQuestions` what it WOULD ask, and `buildQuestions` asks
   * `vehicle_attribution` for a group only some of whose LINES are motor spend.
   * Without the map this function would silently omit exactly those answers
   * from the change panel — a question the subbie was asked and then cannot
   * correct.
   */
  dispositions?: ReadonlyMap<string, Disposition>;
}): readonly EditableAnswer[] {
  const {
    proposals,
    answers,
    locks = [],
    knownVehicles = [],
    dispositions = new Map(),
  } = input;

  const editable: EditableAnswer[] = [];

  for (const answer of answers) {
    // Item 16's rule, not a second copy of it.
    if (!replaceability(answer).replaceable) continue;

    // Ask the deriver what it would want for this id if this answer were missing.
    // `filter` on questionId rather than object identity: the store returns one row
    // per question (latest wins), so the id is the unique key here.
    const without = answers.filter((a) => a.questionId !== answer.questionId);
    const question = buildQuestions(
      proposals,
      without,
      locks,
      knownVehicles,
      dispositions,
    ).find((q) => q.id === answer.questionId);

    // Not asked any more — see property 2 in the doc above. Skipped silently
    // because it is a normal state, not a fault: the batch may have been
    // re-categorised since.
    if (!question) continue;

    editable.push({ question, answer });
  }

  // Stable: rank, then question id, so the list does not reshuffle between renders
  // of the same case.
  return editable.sort(
    (a, b) =>
      rank(a.question.kind) - rank(b.question.kind) ||
      a.question.id.localeCompare(b.question.id),
  );
}
