/**
 * The auto second-check — deterministic rules over a finished recompute.
 *
 * Flags NEVER adjust a figure. Anything flagged routes back into the
 * live-questions flow, because only that step can produce `Confirmed`, and that
 * is what stops an automated adjustment landing on a return unconfirmed.
 */
import {
  type ExpenseCategoryId,
  expenseCategoryById,
} from "@/config/expense-categories";
import {
  SECOND_CHECK_SIGNED_OFF,
  SECOND_CHECK_THRESHOLDS,
  type SecondCheckThresholds,
} from "@/config/second-check";
import type { ConfirmedClaim } from "@/lib/live-questions/types";
import { formatPence } from "@/lib/statement-parse/money";
import type { RecomputeResult } from "./types";

export type SecondCheckCode =
  | "expense_ratio_high"
  | "category_share_high"
  | "single_claim_large";

export interface SecondCheckFlag {
  code: SecondCheckCode;
  /**
   * Customer-readable and DETERMINISTIC. Not model-written: that would be a
   * third Anthropic transport after parse and categorise, needing its own gate,
   * audit trail and sub-processor entry.
   */
  message: string;
  /** The merchant to re-ask about, or null for a case-level flag. */
  merchantKey: string | null;
}

/**
 * The rules, with thresholds passed IN.
 *
 * Split from `runSecondCheck` for the same reason `tieredMileagePence` is split
 * from `mileageClaimPence`: a test wrapped in `if (FLAG)` asserts nothing for
 * the whole life of a closed flag, so the arithmetic gets its own ungated door.
 * Not for direct use by callers — go through `runSecondCheck`.
 */
export function evaluateSecondCheck(
  result: RecomputeResult,
  claims: readonly ConfirmedClaim[],
  thresholds: SecondCheckThresholds,
): readonly SecondCheckFlag[] {
  const flags: SecondCheckFlag[] = [];
  const turnover = result.boxes.box9;

  // A nil turnover makes every ratio meaningless rather than infinite. Recompute
  // refuses that case before we get here, so this is a floor, not a live path.
  if (turnover <= 0) return flags;

  if (result.boxes.box20 / turnover > thresholds.maxExpenseRatio) {
    flags.push({
      code: "expense_ratio_high",
      message:
        "Your expenses are high compared with what you were paid. Please check the payments behind this total before you authorise it.",
      merchantKey: null,
    });
  }

  // Per category, summed ACROSS merchants — one big claim and ten small ones in
  // the same category are the same risk, and only the total reveals it.
  const byCategory = new Map<ExpenseCategoryId, number>();
  for (const c of claims) {
    byCategory.set(
      c.category,
      (byCategory.get(c.category) ?? 0) + c.claimablePence,
    );
  }
  for (const [category, pence] of byCategory) {
    if (pence / 100 / turnover > thresholds.maxSingleCategoryRatio) {
      // The customer-facing label, never the raw id — this string is shown.
      const label = expenseCategoryById(category)?.label ?? "This category";
      flags.push({
        code: "category_share_high",
        message: `${label} makes up a large share of your total. Please check these payments before you authorise them.`,
        merchantKey: null,
      });
    }
  }

  for (const c of claims) {
    if (c.claimablePence >= thresholds.maxSingleClaimPence) {
      flags.push({
        code: "single_claim_large",
        message: `One payment of ${formatPence(c.claimablePence)} is larger than most. Please check it before you authorise it.`,
        merchantKey: c.proposal.group.merchantKey,
      });
    }
  }

  return flags;
}

/**
 * The gated door — the ONE way a flag reaches a customer.
 *
 * While `SECOND_CHECK_SIGNED_OFF` is false this returns nothing, whatever the
 * rules would say, because the thresholds are still ours rather than Aaron's.
 */
export function runSecondCheck(
  result: RecomputeResult,
  claims: readonly ConfirmedClaim[],
): readonly SecondCheckFlag[] {
  if (!SECOND_CHECK_SIGNED_OFF) return [];
  return evaluateSecondCheck(result, claims, SECOND_CHECK_THRESHOLDS);
}
