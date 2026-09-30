/**
 * The auto second-check — deterministic rules over a finished recompute.
 *
 * Flags NEVER adjust a figure. They ask the customer to check a confirmed
 * statement claim or a saved, manually added cost before authorisation.
 */
import type { ExpenseCategoryId } from "@/config/expense-categories";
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
  // NO `category_share_high`. Aaron declined the per-category rule outright on
  // 2026-08-18 — "Any single expense category — Don't need this one" — so the code
  // and its rule are DELETED rather than left unreachable behind a null threshold.
  // Reinstating it should require putting it back to him, which a missing union
  // member forces and a dormant constant would not.
  | "single_claim_large"
  /**
   * They said their CIS statements showed materials, but claimed far less at
   * merchants. Aaron asked for this on 2026-08-13, in the same answer that
   * ruled the CIS materials figure out as a cost: "we could have a warning as
   * in part 1 if the materials cost is less than what was stated".
   *
   * The point is NOT that the shortfall is wrong — it is usually innocent. It
   * is that this is the one place a subbie may believe the materials on their
   * statement already claimed itself, and quietly under-claim a real cost they
   * hold invoices for. It is therefore the rare flag pointing at money the
   * customer is OWED rather than over-claiming.
   */
  | "materials_claimed_low";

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
  for (const item of result.expenses.manualCosts) {
    byCategory.set(
      item.category,
      (byCategory.get(item.category) ?? 0) + item.workPence,
    );
  }
  // Declared CIS materials vs materials actually claimed from merchant records
  // and the customer's added costs. Both already contribute to box 20.
  //
  // Deliberately compares against the CLAIMS, not against a parsed CIS
  // statement. `lib/statement-parse/cis-statement.ts` does extract a materials
  // figure, but nothing in the app imports it — it reaches no database column
  // and no ingest path — so a rule reading it would be asserting a comparison
  // nobody is actually making. Both sides here are figures we hold.
  //
  // Skipped entirely when they declared nothing (null) or declared zero: there
  // is no shortfall to be short of, and dividing by zero would flag every
  // customer whose statements showed no materials at all.
  //
  // Skipped when no tolerance is set. The live ratio is Aaron's 1.0
  // (2026-08-21), so it fires on ANY shortfall. The `> 0` guard below means a customer who
  // declared no materials at all has nothing to fall short OF, and comparing
  // against zero would divide by it. See config/second-check.ts for the
  // counter-argument he was given and overruled.
  const materialsTolerance = thresholds.minMaterialsClaimedRatio;
  const declaredMaterials = result.declaredCisMaterialsPence;
  if (
    materialsTolerance !== null &&
    declaredMaterials !== null &&
    declaredMaterials > 0
  ) {
    const claimedMaterialsPence = byCategory.get("materials") ?? 0;
    if (claimedMaterialsPence / declaredMaterials < materialsTolerance) {
      flags.push({
        code: "materials_claimed_low",
        // Says what to DO about it. The shortfall is usually innocent, so the
        // message must not read as an accusation — and the one action worth
        // naming is finding the invoices, because we do not claim materials
        // from the CIS statement on their behalf.
        message: `You told us your CIS statements show ${formatPence(declaredMaterials)} of materials, but only ${formatPence(claimedMaterialsPence)} of materials spending has been claimed. We do not claim the figure on your statements. It is not proof you paid for anything. If you have merchant invoices or payments for the rest, add them so they are not missed.`,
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
  for (const item of result.expenses.manualCosts) {
    if (item.workPence >= thresholds.maxSingleClaimPence) {
      flags.push({
        code: "single_claim_large",
        message: `The work cost you added, ${item.label} (${formatPence(item.workPence)}), is larger than most. Please check it before you authorise it.`,
        merchantKey: null,
      });
    }
  }

  return flags;
}

/**
 * The gated door — the ONE way a flag reaches a customer.
 *
 * OPEN since 2026-08-19: the thresholds below it are Aaron's (2026-08-18), so flags
 * now reach real customers. This stays the single door regardless — every flag a
 * customer sees passes through here, and the materials rule is still inert inside
 * it because its tolerance is ours rather than his.
 */
export function runSecondCheck(
  result: RecomputeResult,
  claims: readonly ConfirmedClaim[],
): readonly SecondCheckFlag[] {
  if (!SECOND_CHECK_SIGNED_OFF) return [];
  return evaluateSecondCheck(result, claims, SECOND_CHECK_THRESHOLDS);
}
