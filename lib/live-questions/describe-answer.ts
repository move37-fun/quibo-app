import { expenseCategoryById } from "@/config/expense-categories";
import { formatPence } from "@/lib/statement-parse/money";
import type { AnswerDraft } from "./types";

/**
 * An answer the customer already gave, in their own terms — and whether going back
 * and giving a different one would actually take effect.
 *
 * WHY THIS EXISTS. The question flow was forward-only: an answer saved, the server
 * re-derived the OUTSTANDING set with that question removed, and the runner reset to
 * the top of the new list. So a subbie who mistyped their turnover reached the
 * authorisation screen with a wrong figure and no way back to it (item 16 of the
 * staging sign-off). Back-navigation needs two things this module provides: a way to
 * show what was said, and an honest answer to whether it can be changed.
 *
 * ⚠️ NOT EVERY ANSWER IS REPLACEABLE, and offering a Back button over one that isn't
 * would be worse than no Back button at all — the customer would change their answer,
 * see it accepted, and have it silently ignored. `replaceability` names the two that
 * are not, with the reason, so the UI can say so instead.
 *
 * The descriptions are for a CONFIRMATION LINE, not for a form: back-navigation
 * re-asks a question blank rather than pre-filling twenty different components, each
 * of which would need its own hand-written seed expression — twenty chances to put a
 * figure in the wrong box, on a screen whose output is a tax return. One formatter
 * with one test per kind is the safer half of that trade, and retyping a corrected
 * figure is no worse than editing a prefilled one.
 */

/** Whether re-answering would take effect, and why not when it wouldn't. */
export type Replaceability =
  | { replaceable: true }
  | { replaceable: false; reason: string };

const REPLACEABLE: Replaceability = { replaceable: true };

/**
 * Can this answer be replaced by going back and answering again?
 *
 * TWO CANNOT, and both for reasons outside this screen:
 *
 *  - `motor_method` — HMRC's rule is that once flat rates are used for a vehicle they
 *    must go on being used for as long as it is in the business, so the choice is a
 *    LOCK keyed on (person, vehicle). `POST /api/dashboard/answers` refuses a
 *    different method with 409 `method_locked`, and the store keeps only the
 *    first-chosen lock per vehicle. Re-answering the same way is a harmless no-op;
 *    re-answering differently is refused. Either way, an Edit control here would be
 *    offering something the rules do not allow.
 *  - `vehicle_roster` — a roster entry with no id MINTS a `vehicles` row. Someone
 *    going back and retyping "Transit van" would end up owning two Transit vans, and
 *    the method lock hangs off the vehicle id, so the duplicate would carry no
 *    history and could be put on the other method. Adding a vehicle is a forward
 *    action, not an edit.
 *
 * Everything else is genuinely replaceable: `question_submissions` is append-only
 * and read latest-per-question, so a second answer supersedes the first with no
 * migration and nothing to clean up.
 */
export function replaceability(answer: AnswerDraft): Replaceability {
  switch (answer.kind) {
    case "motor_method":
      return {
        replaceable: false,
        reason:
          "HMRC fixes how you work out a vehicle's costs the first time you claim for it, so this one can't be changed here. Contact us if you picked the wrong one.",
      };
    case "vehicle_roster":
      return {
        replaceable: false,
        reason:
          "Your vehicles stay on your account, so this isn't something to answer again. You can add another one at any time.",
      };
    // Ordinary answers, like everything else that falls to the default below —
    // spelled out explicitly rather than left to fall through, so a reviewer
    // grepping this switch for a kind sees every kind decided rather than
    // trusting a catch-all to have covered it correctly.
    case "group_work_amount":
    case "additional_expenses":
    // Replaceable, and it matters that it is: a correction is the customer's
    // route back from a wrong deny-list MATCH, so a mis-tap on that card must
    // be re-answerable — including back to `null`, agreeing with the rule.
    case "deny_list_correction":
    // The two work-use DRAFTS are likewise ordinary and replaceable: nothing
    // is minted or locked by answering them, unlike `vehicle_roster` above —
    // resubmitting one just overwrites the merchant's/vehicle's percentage.
    case "apportionment_work_use":
    case "vehicle_work_use":
      return REPLACEABLE;
    default:
      return REPLACEABLE;
  }
}

/** "Materials", or the raw id if it is not one of the nine. Never an empty string. */
const categoryLabel = (id: string | null): string =>
  id === null ? "not for the business" : (expenseCategoryById(id)?.label ?? id);

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/**
 * One line describing what the customer said.
 *
 * Written for the customer, not for a log: their words and their figures, no question
 * ids, no category slugs. Every branch is exhaustive over `AnswerDraft`, so a new
 * answer kind is a compile error here rather than a blank confirmation line.
 */
export function describeAnswer(answer: AnswerDraft): string {
  switch (answer.kind) {
    case "vehicle_roster":
      return answer.vehicles.length === 0
        ? "No vehicles"
        : answer.vehicles.map((v) => v.label).join(", ");

    case "motor_method":
      return answer.method === "mileage"
        ? `Mileage rate${
            answer.businessMiles === null
              ? ""
              : `: ${answer.businessMiles.toLocaleString("en-GB")} business miles`
          }`
        : "Actual running costs";

    case "vehicle_attribution":
      return "Assigned to one of your vehicles";

    case "use_of_home_hours":
      return `${plural(answer.hoursPerMonth, "hour", "hours")} a month`;

    case "stays_away":
      return answer.staysAway
        ? "I stay away for work"
        : "I do not stay away for work";

    case "use_of_home_months":
      return `${plural(answer.monthsWorkedFromHome, "month", "months")} of the year`;

    case "turnover_declared":
      return `Paid ${formatPence(answer.turnoverPence)}, CIS deducted ${formatPence(
        answer.cisDeductedPence,
      )}`;

    case "cis_materials_declared":
      return `Materials on your CIS statements: ${formatPence(answer.materialsPence)}`;

    case "disposal_proceeds":
      // Zero is a real answer here ("I sold nothing"), so it must read as an answer
      // rather than as an unanswered question.
      return answer.proceedsPence === 0
        ? "Nothing sold"
        : `Sold for ${formatPence(answer.proceedsPence)}`;

    case "disposal_asset_kind":
      return answer.assetKind === "expensed_kit"
        ? "Tools, plant or equipment"
        : "A car, or something you're claiming an allowance on";

    case "missing_vehicle_costs":
      return answer.additionalPence === null
        ? "No other vehicle costs"
        : `${formatPence(answer.additionalPence)} of other vehicle costs`;

    case "confirm_batch":
    case "confirm_group":
      return answer.accepted
        ? `Yes: ${categoryLabel(answer.category)}`
        : "Not for the business";

    case "place_unknown":
    case "personal_spend":
    // A deny-list correction reads the same way to the customer, because it
    // says the same thing: `null` agreed with us, a category overruled our
    // reading of the merchant. The RULE it sits behind is not in the line — a
    // subbie confirming their parking fine should see "not for the business",
    // not a restatement of Aaron's deny list.
    case "deny_list_correction":
      return answer.category === null
        ? "Not for the business"
        : `For work: ${categoryLabel(answer.category)}`;

    case "cash_withdrawal":
      return answer.category === null
        ? "Not for the business"
        : `${formatPence(answer.spentPence)} on ${categoryLabel(answer.category)}`;

    case "apportionment":
      return `${answer.privateUsePercent}% personal`;

    case "vehicle_private_use":
      return `${answer.privateUsePercent}% personal use`;

    case "van_details":
      return answer.onFinance
        ? `On finance with ${answer.financeProvider}`
        : answer.boughtMonth === "before"
          ? "Bought before this tax year"
          : `Bought in ${answer.boughtMonth} for ${formatPence(answer.purchasePence ?? 0)}`;

    case "vehicle_acquisition":
      return answer.acquiredInTaxYear && answer.costPence !== null
        ? `Bought this year for ${formatPence(answer.costPence)}`
        : "Not bought this year";

    case "vehicle_co2":
      return `${answer.co2GramsPerKm} g/km`;

    case "vehicle_new_and_unused":
      return answer.newAndUnused ? "New and unused" : "Second-hand";

    case "vehicle_finance_type":
      return FINANCE_TYPE_LABEL[answer.financeType];

    case "vehicle_finance_owner_option":
      return OWNER_OPTION_LABEL[answer.ownerOption];

    case "group_work_amount":
      return `${formatPence(answer.workPence)} of this was for work`;

    case "additional_expenses":
      // An empty list closes the card ("no, there's nothing else") and must
      // read as an answer, not as a blank line — mirrors `disposal_proceeds`'s
      // zero-is-real-answer treatment above.
      return answer.items.length === 0
        ? "Nothing else to add"
        : `${plural(answer.items.length, "extra cost", "extra costs")} totalling ${formatPence(
            answer.items.reduce((sum, item) => sum + item.workPence, 0),
          )}`;

    // A DRAFT, not a stored `Answer` — see the type's doc. It never reaches
    // this line in production (the route converts it to `apportionment`
    // before anything is saved) but a confirmation-line renderer must still
    // give it real wording, matching `apportionment`'s own line above.
    case "apportionment_work_use":
      return `${answer.workUsePercent}% for work`;

    // Same reasoning as `apportionment_work_use`, per vehicle — matches
    // `vehicle_private_use`'s own line above.
    case "vehicle_work_use":
      return `${answer.workUsePercent}% for work`;

    default: {
      // Exhaustiveness: an unhandled kind is a compile error, not a blank line.
      const unreachable: never = answer;
      return unreachable;
    }
  }
}

/** Customer-facing wording for the finance types. Mirrors the question's own options. */
const FINANCE_TYPE_LABEL: Record<string, string> = {
  outright: "Bought outright",
  hire_purchase: "Hire purchase or finance",
  pcp: "PCP",
  lease: "Lease or contract hire",
  not_sure: "Not sure",
};

const OWNER_OPTION_LABEL: Record<string, string> = {
  yes: "Can keep the car at the end",
  no: "The car goes back at the end",
  unsure: "Couldn't tell from the agreement",
};
