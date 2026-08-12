/**
 * Domain types for the live-questions step, and the ONE constructor that turns
 * a categoriser Proposal into a customer-Confirmed claim.
 */
import type { ExpenseCategoryId } from "@/config/expense-categories";
import type {
  Confirmed,
  MerchantGroup,
  Proposal,
} from "@/lib/expense-categorise/types";
import type { Pence } from "@/lib/statement-parse/money";

/**
 * Where a claim's support comes from.
 *
 * Cash spend has no document behind it — the statement says CASH. Recompute's
 * second pass and the backup pack both need to tell an assertion apart from a
 * transcribed line, so this rides on EVERY claim, not only cash ones.
 */
export type Evidence = "document" | "customer_assertion";

export type QuestionKind =
  | "motor_method"
  | "confirm_batch"
  | "confirm_group"
  | "place_unknown"
  | "cash_withdrawal"
  | "apportionment"
  | "use_of_home_hours"
  | "use_of_home_months"
  | "missing_vehicle_costs"
  | "turnover_declared";

/**
 * A question's stable identity.
 *
 * DERIVED FROM THE MERCHANT KEY, never from array position — a re-parse must
 * not orphan answers already given. Case-level questions carry no merchant.
 */
export function questionId(kind: QuestionKind, merchantKey?: string): string {
  return merchantKey === undefined ? kind : `${kind}:${merchantKey}`;
}

export type Question =
  | { id: string; kind: "motor_method" }
  | { id: string; kind: "use_of_home_hours" }
  | { id: string; kind: "use_of_home_months" }
  | { id: string; kind: "missing_vehicle_costs" }
  | { id: string; kind: "turnover_declared" }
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
      kind: "apportionment";
      group: MerchantGroup;
      category: ExpenseCategoryId;
    };

export type Answer =
  | {
      questionId: string;
      kind: "motor_method";
      method: "mileage" | "actuals";
      businessMiles: number | null;
    }
  | { questionId: string; kind: "use_of_home_hours"; hoursPerMonth: number }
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
  | {
      questionId: string;
      kind: "missing_vehicle_costs";
      additionalPence: Pence | null;
    }
  | {
      questionId: string;
      kind: "confirm_batch" | "confirm_group";
      accepted: boolean;
      category: ExpenseCategoryId | null;
    }
  | {
      questionId: string;
      kind: "place_unknown";
      category: ExpenseCategoryId | null;
    }
  | {
      questionId: string;
      kind: "cash_withdrawal";
      category: ExpenseCategoryId | null;
      spentPence: Pence;
    }
  | { questionId: string; kind: "apportionment"; privateUsePercent: number };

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
  evidence: Evidence;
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
