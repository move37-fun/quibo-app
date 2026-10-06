/**
 * Domain types for the live-questions step, and the ONE constructor that turns
 * a categoriser Proposal into a customer-Confirmed claim.
 */

import type {
  VehicleFinanceType,
  VehicleOwnerOption,
} from "@/config/capital-allowances";
import type { DisposalAssetKind } from "@/config/disposal";
import type { ExpenseCategoryId } from "@/config/expense-categories";
import type {
  Confirmed,
  MerchantGroup,
  Proposal,
} from "@/lib/expense-categorize/types";
import type { ManualCostItem } from "@/lib/expense-form/manual-costs";
import type { Pence } from "@/lib/statement-parse/money";
import type { ExpenseMethod, Vehicle, VehicleKind } from "./method-lock";

/**
 * One option on the attribution screen: a vehicle, plus the method it is locked
 * to, so the question can state the consequence of picking it ("mileage —
 * already covered, not claimed separately") rather than making the customer
 * remember what they chose two screens ago.
 */
export interface VehicleChoice {
  vehicle: Vehicle;
  method: ExpenseMethod;
}

/**
 * Where a claim's support comes from.
 *
 * Cash spend has no document behind it — the statement says CASH. Recompute's
 * second pass and the backup pack both need to tell an assertion apart from a
 * transcribed line, so this rides on EVERY claim, not only cash ones.
 */
export type Evidence = "document" | "customer_assertion";

export type QuestionKind =
  | "vehicle_roster"
  | "motor_method"
  | "vehicle_attribution"
  | "confirm_batch"
  | "confirm_group"
  | "place_unknown"
  | "cash_withdrawal"
  /**
   * A merchant the classifier recognised as private or household spending.
   *
   * NOT named `confirm_personal`, deliberately. On the `confirm_*` kinds a
   * `category: null` means "no override" and `effectiveCategory` falls back to
   * the stored proposal — a documented trap (.claude/rules/document-intake.md),
   * and no new row may be written that way. Here `null` means "not a business
   * cost", which is the `place_unknown` reading and the opposite conclusion.
   * Naming this into the confirm family would put two contradictory meanings on
   * one field that moves real money in both directions.
   *
   * The expected answer is `null` — the screen defaults to leaving the spend
   * out — with a category as the customer's route to say it really was for work.
   */
  | "personal_spend"
  | "apportionment"
  | "use_of_home_hours"
  | "stays_away"
  | "use_of_home_months"
  | "missing_vehicle_costs"
  | "turnover_declared"
  /**
   * How much of what they were paid was shown as materials on their CIS
   * statements.
   *
   * CAPTURED SO WE CAN SAY WE DO NOT USE IT (Aaron, 2026-08-13). The materials
   * figure on a CIS voucher is not evidence a cost was incurred — a contractor
   * may show materials purely so tax is not stopped at source on that slice —
   * so it must never reduce profit. The subbie's real spend reaches us through
   * their categorised merchant transactions instead.
   */
  | "cis_materials_declared"
  /**
   * Did they sell any tools, plant or equipment this year, and for how much?
   *
   * ASKED, never derived — see config/disposal.ts. The categoriser groups money
   * OUT only, so a sale never reaches it, and turnover comes from CIS
   * statements plus the customer's declaration. A disposal is invisible to
   * every automated path in the product.
   */
  | "disposal_proceeds"
  /**
   * WHAT they sold — a car (or other capital-allowance asset) or ordinary kit.
   *
   * Aaron's exception of 2026-08-21, attached to his confirmation of box 10: "The
   * only important exception is cars, and cars will be dealt with on the capital
   * allowances, so we need to know if the disposal proceeds relate to cars or
   * anything that capital allowances should be claimed on."
   *
   * Asked only when they said they sold something FOR MORE THAN NOTHING. A nil
   * disposal has nothing to place, so the follow-up would be pure friction.
   */
  | "disposal_asset_kind"
  /**
   * What share of this vehicle is private, asked once per ACTUALS vehicle.
   *
   * Aaron, 2026-08-10: "any personal usage adjustments needs to apply to motor
   * expenses and the capital allowance claim." One percentage per vehicle
   * governs BOTH — the capital allowance on a car, and that vehicle's
   * missing_vehicle_costs, which until now were claimed whole.
   *
   * Asked for a VAN as well as a car. A van earns no allowance under the cash
   * basis, but its cash fuel and tax/MOT/insurance are just as apportionable.
   */
  | "vehicle_private_use"
  | "van_details"
  /**
   * Was this car bought during the tax year, and for how much.
   *
   * FIRST-YEAR ACQUISITIONS ONLY, and the boolean is what enforces it. A
   * writing-down allowance is a percentage of the written-down value of the
   * pool, which in the year of acquisition IS the cost — a figure the subbie
   * knows. In any later year it is cost minus every prior allowance, which we
   * do not hold and they may not either, so that case is withheld for a human
   * rather than estimated.
   */
  | "vehicle_acquisition"
  /**
   * The car's CO2 figure, which picks the band and therefore the rate.
   *
   * Asked ONLY when acquisition says the car was bought this year, the same
   * conditional shape as use_of_home_months on use_of_home_hours: if there is
   * no allowance to compute, asking is pure friction on a question already
   * answered "no".
   */
  | "vehicle_co2"
  /**
   * Whether the car was NEW AND UNUSED when they bought it.
   *
   * Aaron, 2026-08-18: "The 100% allowance is for a qualifying new and unused
   * zero-emission/electric car. A second-hand electric car goes into the main pool
   * at 18% for this 2025/26 return."
   *
   * ASKED ONLY OF A ZERO-EMISSION CAR, because it is the only case where the answer
   * can change anything — main-rate and special-rate cars take a writing-down
   * allowance whether new or used. Where it DOES apply the swing is 5.5x on the
   * largest single deduction this product can produce, which is why an absent
   * answer withholds rather than defaulting: `true` over-claims a second-hand EV
   * (£30,000 instead of £5,400 on Aaron's own example) and `false` under-claims a
   * legitimate first-year allowance, and both print a figure that reconciles.
   */
  | "vehicle_new_and_unused"
  /**
   * How the car was paid for — outright, HP, PCP, lease, or don't know.
   *
   * Aaron REJECTED the boolean this replaced (2026-08-18): "I wouldn't make 'do you
   * own it outright?' the test because that would be too restrictive. Hire purchase
   * can qualify for capital allowances even though legal ownership has not yet
   * passed." Two of the five answers are neither a yes nor a no — PCP and "not
   * sure" are HELD for a human, because he declined to decide them from the
   * customer's own label for the agreement.
   *
   * Asked before CO2, because a finance type that cannot produce an allowance makes
   * the CO2 question pointless friction.
   */
  | "vehicle_finance_type"
  /**
   * For a PCP or a "not sure": does the agreement let them KEEP the car at the end?
   *
   * THE ONE FACT THAT LIFTS THE HOLDING PEN, and it is deliberately a question about
   * their own paperwork rather than a tax judgement. Aaron's category list of
   * 2026-08-18 already draws the line at a "finance agreement under which they will
   * or may become the owner", so this answer sorts a PCP into a bucket he has ruled
   * on rather than inventing a third treatment — see `resolveFinanceType` in
   * config/capital-allowances.ts.
   *
   * Asked ONLY of the two held types. An outright purchase or a declared lease is
   * already decided, and re-asking would invite a stray answer to re-route it.
   */
  | "vehicle_finance_owner_option"
  /**
   * The part of an ordinary merchant group the subbie says was for work — Rich's
   * "Some" reveal, which opens one work-amount box.
   *
   * ⚠️ NO `Question` COUNTERPART, DELIBERATELY. `buildQuestions` never returns
   * this kind: the expense-form card asks it directly rather than through the
   * question runner's per-kind screens, so it exists here only so `questionId`
   * can mint a stable id for it (a later task calls `questionId("group_work_amount", key)`).
   */
  | "group_work_amount"
  /**
   * Rich's "Anything else?" card — costs that are not on any statement.
   *
   * ⚠️ NO `Question` COUNTERPART, for the same reason as `group_work_amount`
   * above: the expense-form card asks it directly, so this member exists only
   * to let `questionId` mint its id.
   */
  | "additional_expenses"
  /**
   * The customer's correction to a DENY-LIST MATCH — see the `Answer` member of
   * the same name for why the rule itself is not theirs to overrule.
   *
   * ⚠️ NO `Question` COUNTERPART, AND THERE MUST NOT BE ONE — a stronger
   * requirement than for the two kinds above rather than the same one. If this
   * ever entered the outstanding set every subbie would be asked to confirm
   * their own fines. So it lives on THIS union for one purpose only: letting
   * `questionId` mint a stable id for the card field that answers it.
   *
   * ⚠️ THE RULE IS ABOUT THE CORRECTION, NOT ABOUT THE OUTCOME. An UNANSWERED
   * deny-list group produces ZERO questions — nobody is ever asked whether a
   * deny-listed cost is claimable — but once it is affirmatively rescued with a
   * non-null category it takes the same follow-ups every other rescue takes. Do
   * not read this as "`buildQuestions` skips `never_allowable`": that wording
   * stood here until 10 Sep 2026 and caused a Critical over-claim. Reasoning and
   * consequences on the `Answer` member of the same name, and in spec §4.3.
   */
  | "deny_list_correction";

/**
 * A question's stable identity.
 *
 * DERIVED FROM A STABLE KEY, never from array position — a re-parse must not
 * orphan answers already given. The key is the merchant key for per-merchant
 * questions and the `vehicles.id` uuid for per-vehicle ones (both stable across
 * re-runs); case-level questions carry no key at all.
 *
 * The vehicle id is a database uuid rather than the customer's label for
 * exactly this reason: renaming "Transit" to "White Transit" must not orphan
 * the method lock that vehicle already carries.
 */
export function questionId(kind: QuestionKind, key?: string): string {
  return key === undefined ? kind : `${kind}:${key}`;
}

export type Question =
  /**
   * Which vehicles they used for work this year — asked FIRST, because every
   * other motor question is per vehicle and has nothing to hang on until this
   * is answered. `known` is the vehicles this person already declared in an
   * earlier year, so "same van as last year?" is a tick rather than a retype.
   *
   * Asked of EVERYONE, not only of a case with categorised motor spend — see
   * the reasoning at the gate in `buildQuestions`. `allowNone` carries whether
   * this customer may answer "no vehicle": true when nothing in their statements
   * points at a vehicle (so the question is a genuine ask and needs a way out),
   * false when there IS motor spend and that spend must belong to something. The
   * screen must honour it — offering "no vehicle" to a subbie with fuel receipts
   * would strand that spend unattributable, and withholding it from everyone
   * else is the dead end that kept this question gated in the first place.
   */
  | {
      id: string;
      kind: "vehicle_roster";
      known: readonly Vehicle[];
      allowNone: boolean;
    }
  /**
   * How this vehicle is claimed, and how many business miles it did.
   *
   * ASKED EVERY YEAR, even when `locked` is set — and that is not a redundant
   * screen. A locked vehicle's METHOD is settled ("once you use the flat rates
   * for a vehicle, you must continue to do so"), but its MILEAGE is not: the
   * miles are a fact about this tax year and nothing carries them forward. When
   * `locked` is non-null the screen states the method instead of offering it,
   * and the route rejects an answer that contradicts it — suppressing the whole
   * question instead would silently zero a returning subbie's mileage claim.
   */
  | {
      id: string;
      kind: "motor_method";
      vehicle: Vehicle;
      locked: ExpenseMethod | null;
    }
  | { id: string; kind: "use_of_home_hours" }
  | { id: string; kind: "stays_away" }
  | { id: string; kind: "use_of_home_months" }
  | { id: string; kind: "missing_vehicle_costs"; vehicle: Vehicle }
  | { id: string; kind: "turnover_declared" }
  | { id: string; kind: "cis_materials_declared" }
  | { id: string; kind: "disposal_proceeds" }
  | { id: string; kind: "disposal_asset_kind" }
  | { id: string; kind: "vehicle_private_use"; vehicle: Vehicle }
  | { id: string; kind: "vehicle_acquisition"; vehicle: Vehicle }
  | { id: string; kind: "vehicle_co2"; vehicle: Vehicle }
  | { id: string; kind: "vehicle_new_and_unused"; vehicle: Vehicle }
  | { id: string; kind: "vehicle_finance_type"; vehicle: Vehicle }
  | { id: string; kind: "vehicle_finance_owner_option"; vehicle: Vehicle }
  /**
   * Which vehicle this motor spend was for.
   *
   * ASKED ONLY WHEN THE CASE'S METHODS DISAGREE (see `methodsDisagree`). No
   * bank line says which van a Shell transaction was for, so when one vehicle
   * is on mileage and another on actuals the customer is the only one who can
   * say — and getting it wrong moves real money in both directions. Each
   * choice carries its method so the screen can say what picking it means.
   */
  | {
      id: string;
      kind: "vehicle_attribution";
      group: MerchantGroup;
      choices: readonly VehicleChoice[];
    }
  | {
      id: string;
      kind: "confirm_batch" | "confirm_group";
      group: MerchantGroup;
      category: ExpenseCategoryId;
      /** The categoriser's customer-safe sentence. Rendered, never regenerated. */
      reason: string;
    }
  | {
      id: string;
      kind: "place_unknown" | "cash_withdrawal";
      group: MerchantGroup;
    }
  | {
      id: string;
      kind: "personal_spend";
      group: MerchantGroup;
      /** The classifier's customer-safe sentence. Rendered, never regenerated. */
      reason: string;
    }
  | {
      id: string;
      kind: "apportionment";
      group: MerchantGroup;
      category: ExpenseCategoryId;
    };

export type Answer =
  /**
   * The vehicles used for work this tax year.
   *
   * IDS ARE SERVER-MINTED, never taken from the request body. The client posts
   * a label for a vehicle it has not seen before; the route creates the
   * `vehicles` row and stamps the real uuid onto the stored answer. Same
   * discipline as `leads.consent_method` — a client-supplied id here would let
   * one customer's answers point at another customer's vehicle, and the method
   * lock hangs off exactly that id.
   */
  | { questionId: string; kind: "vehicle_roster"; vehicles: readonly Vehicle[] }
  | {
      questionId: string;
      kind: "motor_method";
      /** The vehicle this choice locks — HMRC's rule is per vehicle. */
      vehicleId: string;
      method: ExpenseMethod;
      businessMiles: number | null;
    }
  /** Which vehicle a motor merchant group belongs to. Only asked on mixed methods. */
  | { questionId: string; kind: "vehicle_attribution"; vehicleId: string }
  | { questionId: string; kind: "use_of_home_hours"; hoursPerMonth: number }
  | { questionId: string; kind: "stays_away"; staysAway: boolean }
  /**
   * How many months of the tax year they worked from home for at least the
   * qualifying hours. SEPARATE from the hours answer because HMRC's flat rate is
   * charged PER MONTH: without it recompute would have to assume twelve, which
   * over-claims for anyone who started trading part-way through the year.
   */
  | {
      questionId: string;
      kind: "use_of_home_months";
      monthsWorkedFromHome: number;
    }
  /**
   * The customer's own declaration of what they were paid and what was withheld.
   *
   * ASKED, never derived. `leads` holds no turnover — the calculator's figures
   * live only in the `calc_done` event payload, and an imported cohort lead
   * never saw a calculator at all — so this is the only source a returning
   * customer has. It is also the source the shipped paper-return route already
   * uses (`app/api/prepared-return/route.ts` reads both from its request body).
   *
   * Deliberately NOT derived from CIS statements: those cover CIS work only, so
   * a subbie with any non-CIS income would have their turnover understated,
   * which understates profit and OVERSTATES the refund — the one direction this
   * product must never err in.
   */
  | {
      questionId: string;
      kind: "turnover_declared";
      turnoverPence: Pence;
      cisDeductedPence: Pence;
    }
  /**
   * The materials element shown on their CIS statements for the year.
   *
   * CAPTURED, AND DELIBERATELY NOT USED AS A COST. Aaron, 2026-08-13: "we
   * shouldn't pull the expense of the materials from the CIS statements… some
   * subbies say there is materials on the cis so tax isn't stopped at source,
   * it doesn't always mean there was materials. Also the client should have
   * proof of any expense claim, the cis voucher isn't proof, the builders
   * merchant invoices/payments are."
   *
   * So this figure NEVER reduces profit and NEVER reaches box 20. It earns its
   * place for two other reasons: it lets the screen tell the customer plainly
   * that we do not treat it as a cost (so they know to give us the real spend),
   * and it is the declared side of the second check that compares it against
   * what they actually claimed at merchants.
   *
   * ZERO IS A REAL ANSWER — "my statements show no materials" — for the same
   * reason as `disposal_proceeds`: an absent answer means still outstanding.
   */
  | {
      questionId: string;
      kind: "cis_materials_declared";
      materialsPence: Pence;
      /** Only true after the customer explicitly confirms this was personally paid and claimed. */
      claimAsExpense?: boolean;
    }
  /**
   * What they sold previously-expensed kit for this year.
   *
   * ZERO IS A REAL ANSWER — "no, I sold nothing" — and is why this is stored
   * rather than left unasked. An ABSENT answer means the question is still
   * outstanding; a zero means they have told us. Collapsing the two would let
   * an unanswered case reach a final figure.
   */
  | {
      questionId: string;
      kind: "disposal_proceeds";
      proceedsPence: Pence;
    }
  /** Per vehicle, like the method it is gated on — a two-van subbie has two sets of costs. */
  | {
      questionId: string;
      kind: "missing_vehicle_costs";
      vehicleId: string;
      additionalPence: Pence | null;
    }
  | {
      questionId: string;
      kind: "confirm_batch" | "confirm_group";
      accepted: boolean;
      category: ExpenseCategoryId | null;
      /** Food and travel share one tax category but have separate review groups. */
      reviewGroup?: "food" | "travel_and_accommodation";
      /** A category move into payment-by-payment review still owes the ticks. */
      paymentsConfirmed?: boolean;
      /** Exact work payments selected for this merchant; all others stay out. */
      selectedLineKeys?: readonly string[];
    }
  | {
      questionId: string;
      kind: "place_unknown";
      category: ExpenseCategoryId | null;
    }
  /**
   * `null` = leave it out (the expected answer, and what an untouched screen
   * submits). A category = the customer overruled us and says it was for work.
   */
  | {
      questionId: string;
      kind: "personal_spend";
      category: ExpenseCategoryId | null;
    }
  /**
   * A correction to a DENY-LIST MATCH, never to the deny-list rule.
   *
   * `NEVER_ALLOWABLE` entries are lowercase substrings matched with
   * `text.includes()` against the merchant key and every line description
   * (config/expense-categories.ts), and that match is a guess: "payment on
   * account" is standard builders'-merchant wording as well as HMRC's, so a
   * subbie paying down a trade account can be denied as personal tax. The rule
   * ("a parking fine is never deductible", Aaron 5 Aug 2026) is not the
   * customer's to overrule; the classification is theirs to correct, and they
   * are the only person who knows what the payment was for. Aaron set the
   * precedent himself on client entertaining, where no narrative can
   * distinguish it from subsistence: "2. Agreed with it being a confirmation"
   * (7 Aug 2026).
   *
   * `null` = agreed, leave it out. A category = "that is not what this was".
   * Same semantics as `personal_spend`, deliberately — see `effectiveCategory`.
   *
   * ⚠️ THERE IS NO MATCHING `Question` MEMBER, AND MUST NOT BE. If this entered
   * the outstanding set every subbie would be asked to confirm their own fines
   * and Aaron's "stated, not negotiable" ruling would be inverted into an
   * interrogation. It is answerable from a card field whose questionId is never
   * outstanding — the same shape as `works_from_home` and
   * `additional_expenses`.
   *
   * ⚠️ THAT IS NOT THE SAME AS "`buildQuestions` SKIPS `never_allowable`", which
   * is what this comment used to say, and the difference caused a Critical
   * defect (spec §4.3, narrowed 10 Sep 2026). Two different questions:
   *  - FORBIDDEN — "is this deny-listed cost claimable?" An UNANSWERED
   *    deny-list group produces ZERO questions. That is the whole of the
   *    ruling, and it is unchanged.
   *  - REQUIRED — "how much of this already-rescued cost was private?" Once the
   *    customer has affirmatively corrected the match to a non-null category,
   *    the group takes the same follow-ups every other rescue takes —
   *    attribution first, then apportionment. Withholding them is not caution:
   *    `motor_and_fuel` and `phone_and_internet` both need a private-use share,
   *    so the group's FULL total lands on box 20 with the private part never
   *    asked for and never deducted, while the identical correction routed
   *    through `personal_spend` is apportioned. Restoring the bare `continue` in
   *    `buildQuestions` to match some future reading of this comment
   *    reinstates exactly that over-claim.
   */
  | {
      questionId: string;
      kind: "deny_list_correction";
      category: ExpenseCategoryId | null;
    }
  | {
      questionId: string;
      kind: "cash_withdrawal";
      category: ExpenseCategoryId | null;
      spentPence: Pence;
    }
  | { questionId: string; kind: "apportionment"; privateUsePercent: number }
  /**
   * PER VEHICLE. `privateUsePercent` rather than a business-use share, matching
   * the existing `apportionment` answer, so the two can never be confused at a
   * call site — inverting one of them silently claims the private share.
   */
  | {
      questionId: string;
      kind: "vehicle_private_use";
      vehicleId: string;
      privateUsePercent: number;
    }
  /** The one van's financing and purchase details, recorded on the van step. */
  | {
      questionId: string;
      kind: "van_details";
      vehicleId: string;
      onFinance: boolean;
      financeProvider: string | null;
      boughtMonth: string | null;
      purchasePence: Pence | null;
    }
  /**
   * `costPence` is null exactly when `acquiredInTaxYear` is false — a car not
   * bought this year has no cost to give. Carried in ONE answer rather than
   * two so the second screen does not exist only to be skipped.
   */
  | {
      questionId: string;
      kind: "vehicle_acquisition";
      vehicleId: string;
      acquiredInTaxYear: boolean;
      costPence: Pence | null;
    }
  | {
      questionId: string;
      kind: "vehicle_co2";
      vehicleId: string;
      co2GramsPerKm: number;
    }
  /**
   * Whether the car was new and unused when bought — the condition on the 100%
   * first-year zero-emission allowance (Aaron, 2026-08-18).
   *
   * A plain boolean with no "unknown" member on purpose: an unanswered question is
   * already represented by the ABSENCE of this answer, and that absence withholds
   * the allowance. Adding a third state would give the same situation two encodings,
   * one of which would eventually be treated as a decided No.
   */
  | {
      questionId: string;
      kind: "vehicle_new_and_unused";
      vehicleId: string;
      newAndUnused: boolean;
    }
  /**
   * How the car was financed. See `financeTypeAllowsAllowance` in
   * config/capital-allowances.ts for what each value means for the claim — the rule
   * lives there so this stays a plain record of what the customer said.
   */
  | {
      questionId: string;
      kind: "vehicle_finance_type";
      vehicleId: string;
      financeType: VehicleFinanceType;
    }
  /**
   * Whether a PCP/"not sure" agreement offers a route to ownership. Read together
   * with the finance type by `resolveFinanceType`, which owns the mapping — this
   * stays a plain record of what the customer said.
   */
  | {
      questionId: string;
      kind: "vehicle_finance_owner_option";
      vehicleId: string;
      ownerOption: VehicleOwnerOption;
    }
  /**
   * Whether the disposal was a car / capital-allowance asset or ordinary kit. Read
   * with the proceeds by `disposalPlacement`, which owns the placement rule.
   */
  | {
      questionId: string;
      kind: "disposal_asset_kind";
      assetKind: DisposalAssetKind;
    }
  /**
   * The part of an ordinary merchant group the subbie says was for work —
   * Rich's "Some" reveal, which opens one work-amount box.
   *
   * FED INTO `claimFrom`'s EXISTING `declaredSpentPence`, not a second claim
   * path: that parameter already exists for cash withdrawals, and reusing it
   * means a partial group is reduced by exactly the same arithmetic as every
   * other claim rather than by a parallel copy of it.
   *
   * Integer pence and never nullable. A blank box is an ABSENT answer (still
   * pending), which is not the same as a declared zero — Rich: "A missing or
   * unsure work amount remains pending; it does not become 100% or zero
   * automatically."
   */
  | {
      questionId: string;
      kind: "group_work_amount";
      merchantKey: string;
      workPence: Pence;
    }
  /**
   * Rich's "Anything else?" card — costs that are not on any statement.
   *
   * An EMPTY list is a real answer ("no, there's nothing else") and is what
   * closes the card. Absent means still unanswered. Item and work cost are
   * enough to save a row: Rich is explicit that a date or supporting
   * explanation is asked for only where it resolves a real issue, and that a
   * missing receipt is not an automatic rejection. The group and paid month
   * keep the row in the same place the customer chose and the tax year they
   * are answering for.
   */
  | {
      questionId: string;
      kind: "additional_expenses";
      items: readonly ManualCostItem[];
    };
// Hours worked at home per month, reached through "Anything else?" rather than
// asked of everyone, reuses the EXISTING `use_of_home_hours` kind above — it is
// distinct only in how it is REACHED, so no new Answer member is needed for it.

/**
 * What the CLIENT posts for the roster question.
 *
 * A separate type from `Answer` rather than a cast, because the two genuinely
 * differ: a vehicle the customer has just named has NO id yet, and `id: null`
 * is how the client says so. `POST /api/dashboard/answers` creates the row,
 * stamps the real uuid on, and stores a proper `Answer`. Modelling this as an
 * `Answer` with a lie in it would put a client-supplied id one careless edit
 * away from becoming the key a regulated method lock hangs off.
 */
export interface VehicleRosterDraft {
  questionId: string;
  kind: "vehicle_roster";
  vehicles: readonly {
    id: string | null;
    label: string;
    /**
     * Car/van or motorcycle — REQUIRED, because the route refuses a roster
     * entry without one rather than defaulting (defaulting is how a motorcycle
     * lands on the 45p car rate silently). Declared here so a client that
     * stops sending it is a compile error, not a 400 discovered in production.
     *
     * Only honoured for a NEW vehicle (`id: null`); for an existing one the
     * server reads the kind off its own row.
     */
    kind: VehicleKind;
  }[];
}

/**
 * A work-use percentage for a merchant group, as the customer answered it.
 *
 * ⚠️ A DRAFT, not an `Answer`, and the distinction is load-bearing. Rich's form
 * asks "What percentage was for work?"; we store PRIVATE use. The route converts
 * through `privateUsePercentFromWorkUse` and saves an `apportionment` answer —
 * so a client can never write a private-use field directly with a work-use
 * number. Same discipline as `VehicleRosterDraft`, whose ids are minted
 * server-side.
 */
export interface ApportionmentWorkUseDraft {
  questionId: string;
  kind: "apportionment_work_use";
  merchantKey: string;
  workUsePercent: number;
}

/** The same, per vehicle. Resolves to a `vehicle_private_use` answer. */
export interface VehicleWorkUseDraft {
  questionId: string;
  kind: "vehicle_work_use";
  vehicleId: string;
  workUsePercent: number;
}

/** Anything the question runner can post — see `VehicleRosterDraft`. */
export type AnswerDraft =
  | Answer
  | VehicleRosterDraft
  | ApportionmentWorkUseDraft
  | VehicleWorkUseDraft;

/**
 * How a claim got from the bank's figure to the claimed one.
 *
 * WHY THIS IS CARRIED rather than recomputed at render time. The authorisation
 * screen shows a group header (the claim) above the group's payment lines (the
 * gross), and where a reduction applied those two legitimately disagree — a
 * phone group of 12 × £32.50 = £390.00 claimed at £78.00 because the customer
 * said 80% personal. Before this existed the reduction was applied and
 * forgotten, so the screen whose entire purpose is that the figure is checkable
 * showed an £78.00 header over £390.00 of lines with nothing to reconcile them.
 * Aaron's standard is that the customer "needs to be able to see how each figure
 * is made up... for them to reliably authorise them", and a mismatch they cannot
 * explain from the screen fails it.
 *
 * NOT derivable from `claimablePence` and the group total: dividing one by the
 * other cannot tell an apportionment from a cash portion, and `afterPrivateUse`
 * rounds, so the percentage would be a guess on a regulated figure.
 *
 * TWO INDEPENDENT REDUCTIONS, each nullable, rather than a two-kind union —
 * because a cash withdrawal routed to an apportionable category takes BOTH (see
 * "apportions a cash withdrawal answered as an apportionable category" in
 * apply.test.ts: £400 withdrawn, £300 declared as business spend, 20% private
 * use, £240 claimed). A union would have made that case unrepresentable, and the
 * screen would have explained only half of the gap.
 */
export interface ClaimBasis {
  /**
   * Σ the group's money-out lines — `group.totalPence`, which is exactly what
   * `GroupLines` renders and therefore what the customer sums by hand.
   */
  grossPence: Pence;
  /**
   * Cash withdrawals only: the part the customer said was business spend. Null
   * for every other claim, and that null is also how the screen knows to say
   * "withdrawn" rather than "total".
   */
  declaredSpentPence: Pence | null;
  /**
   * The PRIVATE-use share the customer gave, null when the category needed none.
   * Private, not business, matching the `apportionment` answer it comes from —
   * see the warning on that variant. The screen renders `100 - privateUsePercent`.
   */
  privateUsePercent: number | null;
}

/**
 * A claim the customer actually made.
 *
 * The wrapper is not decoration. `category` MAY differ from the proposed one
 * (they picked something else) and `claimablePence` MAY differ from the group
 * total (apportionment, or only part of a cash withdrawal). The branded
 * `proposal` is the proof of confirmation; these fields are what they said.
 */
export interface ConfirmedClaim {
  proposal: Confirmed;
  category: ExpenseCategoryId;
  claimablePence: Pence;
  /** Original payment identities when a rescued AI exclusion was selected line by line. */
  sourceLineKeys?: readonly string[];
  evidence: Evidence;
  /**
   * Why `claimablePence` is not simply the sum of the lines — null when it IS,
   * which is the common case and needs no explaining.
   *
   * REQUIRED, not optional, and required for the same compliance reason
   * `GroupLines.category` is: an optional field lets a future call site mint a
   * reduced claim with no explanation behind it, on the one screen whose job is
   * making the figure checkable, and nothing would fail.
   */
  basis: ClaimBasis | null;
}

/**
 * Brand a proposal as customer-confirmed. The ONLY producer of `Confirmed`.
 *
 * Takes the answer, not just the proposal: a confirmation cannot be minted
 * without the customer input that justifies it. Same instinct as
 * `Reconciled<T>` — the unsafe path is unrepresentable, not merely discouraged.
 */
export function asConfirmed(proposal: Proposal, answer: Answer): Confirmed {
  // `answer` is required for its TYPE CONTRACT, not consumed at runtime — the
  // brand is what asserts confirmation happened, this is the compile-time gate
  // that stops a bare Proposal from being minted into a Confirmed unattended.
  void answer;
  return proposal as Confirmed;
}
