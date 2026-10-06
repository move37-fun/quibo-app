// lib/expense-form/types.ts
import type { ExpenseCategoryId } from "@/config/expense-categories";
import type {
  CandidateLine,
  MerchantGroup,
} from "@/lib/expense-categorize/types";
import type { Pence } from "@/lib/statement-parse/money";
import type { ExclusionReason } from "./exclusion-reason";
import type { ManualCostItem } from "./manual-costs";
import type { WorkUsePercent } from "./percent";

// Re-exported from the same module as `ExpenseCard`, so a consumer of the
// card type gets the reason type from one place rather than reaching into
// exclusion-reason.ts directly.
export type { ExclusionReason } from "./exclusion-reason";

/** Rich's rule version, stamped on every answer this form saves. */
export const EXPENSE_FORM_RULE_VERSION = "3.3";

/**
 * What a card is ABOUT, for titling and question shape only.
 *
 * ⛔ NOT a claim category. The nine `ExpenseCategoryId` values decide
 * allowability and are signed off behind `EXPENSE_TAXONOMY_SIGNED_OFF`; this
 * type decides which words the subbie reads. Adding a value here is free;
 * adding one to `ExpenseCategoryId` reopens an allowability sign-off.
 */
export type PresentationCategory =
  | "tools_materials"
  | "clothing"
  | "phone"
  | "vehicle"
  | "accountancy"
  | "accommodation"
  | "travel"
  | "subsistence"
  | "other";

export type FieldControl =
  | "choice"
  | "money"
  | "percentage"
  | "short_text"
  | "item_amount_rows"
  | "category"
  | "cash_withdrawal";

export interface ChoiceOption {
  value: string;
  label: string;
}

/** A stored answer, as the card renders it back for editing. */
export type CardAnswerValue =
  | { kind: "choice"; value: string }
  | { kind: "money"; pence: Pence }
  | {
      kind: "cash_withdrawal";
      category: ExpenseCategoryId | null;
      spentPence: Pence;
    }
  | { kind: "work_use_percent"; percent: WorkUsePercent }
  | {
      /**
       * A plain bounded count — today only `use_of_home_hours` (hours per
       * month). Deliberately NOT `work_use_percent`: that brand is a
       * percentage of work use and this is neither bounded at 100 nor a share
       * of anything, so reusing it would let an hours figure reach a
       * percentage field (and vice versa) without a type error.
       */
      kind: "count";
      value: number;
    }
  | { kind: "text"; text: string }
  | { kind: "items"; items: readonly ManualCostItem[] }
  | {
      /**
       * RESERVED for the follow-up PR (spec §8): letting a subbie tick the
       * trip's own already-parsed food/travel lines, joined by date window
       * against the suppressed subsistence groups. No `FieldControl` renders
       * this yet (task 17 removed the dead `trip_costs` field that used to),
       * and no producer constructs it — kept because `presentation-category.ts`
       * records why the route matters ("suppressing it would lose the only
       * route by which travel meals can legitimately be claimed") and this is
       * the shape that follow-up builds against.
       */
      kind: "linked_costs";
      transactionIds: readonly string[];
    }
  | {
      /**
       * A category the CUSTOMER named, or null for "not for the business".
       * Distinct from `choice` because its values are `ExpenseCategoryId`s, and
       * a plain string choice would let a presentation value reach a claim.
       */
      kind: "category";
      category: ExpenseCategoryId | null;
    };

export interface CardField {
  /** Stable within the card. Matches Rich's field ids where one exists. */
  id: string;
  /** Case tax year for the temporary item-row editor's paid-month default. */
  taxYear?: string;
  /**
   * The `question_submissions` question id this field writes to, or null for a
   * display-only field. The save route REFUSES a null-questionId field.
   */
  questionId: string | null;
  label: string;
  control: FieldControl;
  /**
   * One or two short sentences saying what was found and what the answer means.
   *
   * NON-OPTIONAL on purpose. Rich requires it — "Every visible question has one
   * or two short sentences" — so the type makes an un-helped field impossible
   * rather than merely discouraged.
   */
  help: string;
  /**
   * Reveal condition, evaluated against this card's answers. Null = always
   * shown.
   *
   * `equalsIfAnswered` (Task 20, fix round 1) is a SECOND accepted value for
   * `field`'s reading, gated on THIS field's own id already carrying a prior
   * answer — i.e. "also reveal on this second value, but only once this
   * field already has something on record for it". It exists so a
   * correction FROM "Some" TO "All for work" keeps its money box visible
   * (both in the client's render and in the save route's own visibility
   * check, which is the same function on the same rebuilt form — see
   * `visibleCardFields`), while a FRESH "All for work" — nothing on record
   * yet — still reveals no box at all, unchanged from before Task 20.
   */
  when: { field: string; equals: string; equalsIfAnswered?: string } | null;
  options?: readonly ChoiceOption[];
  /** money control: inclusive bounds, whole pence. `maxMinor` is the group total. */
  minMinor?: Pence;
  maxMinor?: Pence;
  /** percentage control: always 0..100. */
  min?: number;
  max?: number;
  /**
   * Render a second input beside this one taking the same answer the other way
   * round — a percentage box next to an amount, or an amount box next to a
   * percentage. The value is the group total the two are shares of.
   *
   * ⚠️ ONE FIELD WITH TWO WAYS IN, NEVER A SECOND FIELD. A `CardField` carries
   * a `questionId` and the save route persists whatever visible field it finds,
   * so a second field here would mint a second answer for one fact and the two
   * could disagree — and on an apportioned card the second answer would be a
   * `group_work_amount`, which `claimFrom` (lib/live-questions/apply.ts) reads
   * as a reason to switch apportionment off entirely. Whichever box is typed,
   * the value POSTED is this field's own kind; the other box only ever displays
   * what that value implies (`workUseFromPence`/`applyWorkUse`, ./percent.ts).
   *
   * Undefined leaves the field with the single control it has today, which is
   * every field except the work-share ones.
   */
  linkedShareTotalPence?: Pence;
  /** Prefilled prior answer, rendered as an editable summary. */
  answer: CardAnswerValue | null;
  /**
   * A prior answer whose SCOPE no longer matches this group, offered as a
   * suggestion rather than applied.
   *
   * The product owner: "A saved percentage can be suggested where applicable,
   * with its scope clear." When this is set, `answer` is null — the question
   * is outstanding again, and the old value is shown as something the subbie
   * may reuse, not as something already recorded. See
   * lib/expense-form/scope.ts and `buildExpenseForm`'s stale-scope filter for
   * the defect this closes: a second statement upload that adds lines to a
   * merchant group must not let the group's earlier "all for work" answer
   * silently cover transactions the customer has never seen.
   */
  suggestion: CardAnswerValue | null;
}

/** Rich's §6 statuses. Only `ready_for_draft` reaches the draft total. */
export type CardStatus =
  | "needs_answer"
  | "needs_review"
  | "ready_for_draft"
  | "excluded";

export interface ExpenseCard {
  /** A merchant-group key, or a vehicle id for an aggregated vehicle card. */
  id: string;
  presentationCategory: PresentationCategory;
  /** The nine signed-off categories decide the claim. Never derived from presentation. */
  claimCategory: ExpenseCategoryId;
  /** Category-level title, per the screenshot: "Van costs", not "Shell fuel". */
  title: string;
  /** Named in the HELPER TEXT, not the title. */
  merchants: readonly string[];
  /**
   * A vehicle card aggregates several merchant groups — fuel, garage, insurer,
   * DVLA all categorise as `motor_and_fuel` but arrive separately. Every other
   * card holds exactly one.
   */
  groups: readonly MerchantGroup[];
  /** The amount found. ALWAYS displayed, whatever the status. */
  statementTotalPence: Pence;
  /** Rich's constant. See `FORM_COPY.amountMeaning`. */
  amountMeaning: string;
  status: CardStatus;
  /** The customer explicitly answered that they used no vehicle for work this year. */
  noVanAnswer?: boolean;
  /** A saved No to staying away excludes this travel or food merchant. */
  stayAwayExcluded?: boolean;
  /** False after a category move into Food/Travel until payment ticks are confirmed. */
  paymentSelectionConfirmed?: boolean;
  /** Vehicle card: confirmation is per merchant, not per aggregated vehicle. */
  paymentSelectionConfirmedByMerchantKey?: Readonly<Record<string, boolean>>;
  /**
   * WHY this card is not claimed, or null when it is claimable.
   *
   * ⚠️ Read `status === "excluded"` for WHETHER; read this for WHY. The two are
   * separate because the reason decides which control the card carries and the
   * status does not: a customer's own decline is theirs to reverse with the
   * card's ordinary choice control, while a deny-list match needs the matched
   * phrase, a warning, and a correction that never disputes the rule.
   */
  exclusionReason: ExclusionReason | null;
  /** The classifier's original exclusion, retained when a customer corrects it. */
  aiExclusionOrigin:
    | {
        kind: "personal";
        personalReason?: "food_shopping" | "ordinary_clothing" | "other";
      }
    | { kind: "never_allowable" | "place_unknown" | "cash_withdrawal" }
    | null;
  /**
   * The deny-list phrase that matched, for a `never_allowable` card only; null
   * everywhere else.
   *
   * Carried on the card because the CARD shows it to the customer
   * (`FORM_COPY.denyListWarning`) and `fieldsFor` is not given the outcome.
   * Showing the trigger is what makes the correction informed — a customer who
   * can see we objected to the words "payment on account" can tell us it was
   * their builders' merchant; one shown only "not allowable" cannot.
   */
  matchedPhrase: string | null;
  /**
   * At least one outstanding question keeping this card `needs_answer` has NO
   * field on the card, so it is asked by the still-mounted question runner
   * BELOW the form rather than here.
   *
   * ⚠️ WHY THE CARD HAS TO SAY THIS. `needs_answer` means "something is
   * outstanding", never "there is a control here for it", and the two come
   * apart routinely: a rescued group's `apportionment` has no field here,
   * and the vehicle card carries nothing for `motor_method` or
   * `vehicle_attribution`. Such a card is
   * badged "Needs your answer" and counted in "{n} questions still to answer
   * — they're in the list above" while offering nothing (or nothing relevant)
   * to answer, which reads as a broken card. `ExpenseCardView` renders
   * `FORM_COPY.askedBelow` for it. Cash withdrawals now carry their own
   * combined category and amount control instead.
   *
   * False for every card that is not `needs_answer`, and for one whose fields
   * cover every question touching it.
   */
  askedBelow: boolean;
  /**
   * What it WOULD claim, shown separately while held. Null when the card is not
   * held — and ALSO null when held but not yet quantifiable: Arco with no
   * clothing-type answer has no possible amount, only a `statementTotalPence`,
   * while the van, whose percentage is answered, has £1,488.
   */
  possiblePence: Pence | null;
  /** What it DOES claim. Non-null only when `ready_for_draft`. */
  claimablePence: Pence | null;
  /** Vehicle cards alone: each merchant's confirmed claim, including partial selections. */
  countedPenceByMerchantKey?: Readonly<Record<string, Pence>>;
  fields: readonly CardField[];
  /** For `GroupLines` expansion — an Aaron sign-off condition (7 Aug 2026). */
  lines: readonly CandidateLine[];
}

export interface ExpenseForm {
  taxYear: string;
  ruleVersion: string;
  /** Saved answer to the case-level travel and food gate. */
  staysAway?: boolean | null;
  stayAwayRelevant?: boolean;
  /** True for Rich's specimen. Blocks authorisation. */
  isSpecimen: boolean;
  cards: readonly ExpenseCard[];
  /** Customer-entered work costs missing from statements, saved as one answer. */
  manualCosts: readonly ManualCostItem[];
  /** Σ `claimablePence` over ready cards plus saved manual work costs. */
  draftTotalPence: Pence;
  /**
   * Σ `possiblePence` over held cards. Displayed separately, NEVER added in.
   * Held cards with a null `possiblePence` contribute nothing: an unquantifiable
   * hold cannot be totalled, and inventing a figure for it is exactly the
   * fabrication Rich forbids.
   *
   * ⚠️ There is deliberately NO combined total. A combined figure is the number
   * someone would put on a return, and it would be wrong — the same reason
   * `CapitalAllowanceComponents` carries two totals and no sum.
   */
  heldTotalPence: Pence;
  /**
   * Whether anything is held whose amount we CANNOT STATE YET.
   *
   * ⛔ THIS IS WHY A ZERO `heldTotalPence` IS AMBIGUOUS, AND IT IS NOT
   * DERIVABLE FROM THE TOTALS. A held card whose `possiblePence` is null adds
   * nothing to the sum, so zero means "we cannot put a figure on it" when this
   * is true and a real nil when it is false. Callers that print the held total
   * must branch on THIS, never on a question count: the runner remainder is
   * blind to a card held on a question the card itself carries (Arco's
   * clothing type), which is how a bare "£0.00" reached a subbie's screen.
   *
   * ⚠️ DERIVED IN `buildExpenseForm`, EXCLUDING THE ALWAYS-OPEN CARD BY ID.
   * Do not re-derive it at a call site by filtering on `statementTotalPence`:
   * "Anything else?" is not the only card that can be held with nothing found
   * on a statement — a subbie with a vehicle on record and no motor spending
   * yet gets a vehicle card with a zero statement total, and that one IS a
   * real unquantifiable hold.
   */
  hasUnquantifiedHold: boolean;
}

/**
 * The one card that is always present, always optional and never outstanding.
 *
 * Exported so the places that must single it out agree on the string. It was
 * written out by hand in three modules, and the fourth got it wrong.
 */
export const ALWAYS_OPEN_CARD_ID = "additional_expenses";
