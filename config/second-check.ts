/**
 * ============================================================================
 *  AUTO SECOND-CHECK — THRESHOLDS AND GO-LIVE GATE
 * ============================================================================
 *
 *  The brand guard with no accountant in the loop: flag anything aggressive
 *  back into the questions rather than letting it reach a return unexamined.
 *
 *  WHY THESE ARE RULES AND NOT A MODEL'S OPINION. Whether a claim is
 *  over-claimed is a regulated judgement. A model deciding it would be exactly
 *  the "invent an authoritative figure" failure every sign-off gate in this
 *  repo exists to prevent, and it would be invisible: an over-claim a model
 *  waved through renders identically to one it never saw.
 *
 *  If a model is ever added to WRITE the explanation for a check that has
 *  already fired, it must NOT be told what the thresholds are — the same leak
 *  rule as CATEGORISE_LEAK_MARKERS and RECONCILIATION_LEAK_MARKERS, and sharper
 *  here, because a model that knows the tolerance writes an explanation shaped
 *  to pass it.
 *
 *  ⚠️ A CAR'S CAPITAL ALLOWANCE IS NOT COVERED BY ANY RULE HERE, and that is
 *  correct BY CONSTRUCTION rather than an oversight: `runSecondCheck` operates
 *  on `ExpenseComponents` and confirmed claims — box 20 — while a capital
 *  allowance reaches box 24.1 or box 25 and reduces box 28 instead (see
 *  lib/recompute/capital-allowance.ts). Neither `maxExpenseRatio` nor
 *  `maxSingleClaimPence` ever sees it, because neither is computed over it.
 *
 *  THE GATE IS NOW OPEN, WHICH MAKES THIS SHARPER RATHER THAN HISTORICAL. A 100%
 *  first-year allowance on a new electric car reaches box 24.1 and can be the
 *  single largest deduction this product ever produces — comfortably larger than
 *  the whole of box 20 — so the biggest number on the return is live and
 *  unexamined by every rule below. If a check on capital allowances is ever
 *  wanted it needs its own rule and its own threshold, agreed with Aaron; widening
 *  these two cannot reach it.
 * ----------------------------------------------------------------------------
 */

/**
 * Global gate. While `false`, no second-check flag may reach a customer.
 *
 * Same shape as `RATES_SIGNED_OFF` in config/trade-rates.ts and
 * `BANK_FEED_ENABLED` in config/bank-feed.ts: the dangerous path stays closed
 * by default and opens as a deliberate, reviewable one-line change.
 *
 * OPEN as of 2026-08-19. Aaron set the thresholds on 2026-08-18:
 *
 *   "Let's use the following as internal prompts for now: a) Total expenses — 30%
 *    of turnover. b) Any single expense category — Don't need this one. c) Any
 *    single payment/expense — £5,000. d) If one fires — yes, ask them to
 *    double-check and confirm it. These are review prompts only, not HMRC limits
 *    or an indication that anything below them is automatically correct. The
 *    wording on the screen should also make clear that they are still approving
 *    the whole return, not just the items we have highlighted."
 *
 * ⚠️ HIS LAST TWO SENTENCES ARE PART OF THE SIGN-OFF, NOT A PREAMBLE. 30% is not a
 * rule from HMRC, and nothing below it is thereby correct — customer-facing copy
 * must not imply either. And he has now made the whole-return point TWICE (also
 * 2026-08-13: "so long as that doesn't then imply the rest of the information
 * doesn't need their approval"), which makes it the thing he cares most about
 * here. It is pinned by a test on the authorisation copy.
 *
 * ONE THRESHOLD IS STILL OURS AND IS THEREFORE INERT — see
 * `minMaterialsClaimedRatio`.
 */
export const SECOND_CHECK_SIGNED_OFF = true;

export interface SecondCheckThresholds {
  /** Total expenses ÷ turnover above which the whole claim is re-asked. */
  maxExpenseRatio: number;
  /** A single claim at or above this is re-asked on its own. In PENCE. */
  maxSingleClaimPence: number;
  /**
   * How far the materials a customer CLAIMED (from merchant invoices) may fall
   * short of the materials they said their CIS statements show, before we ask
   * them about it. A ratio of the declared figure, so 0.5 means "claimed less
   * than half of what the statements showed".
   *
   * A TOLERANCE IS REQUIRED, not a nicety. Some shortfall is normal and
   * innocent — VAT, a merchant paid in cash, materials bought in a different
   * tax year, or a contractor who printed a materials figure when there were
   * none at all (Aaron's own point: it is sometimes shown purely so tax is not
   * stopped at source). A strict "claimed < declared" test would fire on
   * almost every honest case and train people to click past the check.
   *
   * ⚠️ NULL MEANS THE RULE CANNOT FIRE, AND IT IS NULL TODAY. The RULE is Aaron's —
   * he asked for it on 2026-08-13 ("we could have a warning as in part 1 if the
   * materials cost is less than what was stated") — but the NUMBER never was.
   * Nobody put it to him, so opening the gate with a tolerance we invented would
   * be exactly the failure every gate in this repo exists to prevent.
   *
   * THE COST OF WAITING RUNS AGAINST THE CUSTOMER, which is why it is the first
   * question in the reply rather than a footnote. This is the one flag that points
   * at money the subbie is OWED rather than at an over-claim: someone who believes
   * the materials figure on their CIS statement already claimed itself will quietly
   * leave real invoiced costs out. Suppressing it errs against them, not against
   * HMRC — the opposite direction from every other withholding here.
   */
  minMaterialsClaimedRatio: number | null;
}

/**
 * AARON'S FIGURES, 2026-08-18 — except the materials tolerance, which is still
 * unset because he was never asked for it.
 *
 * ⚠️ 30% IS HALF THE PLACEHOLDER HE WAS OFFERED. The suggestion put to him was 60%
 * and he corrected it, so this is materially stricter and will flag far more cases
 * than the old number implied. Do not read the change as cosmetic: check the
 * expected flag volume against real categorised data before assuming the questions
 * step can absorb it.
 *
 * `maxSingleCategoryRatio` IS GONE FROM THE TYPE, not set to a sentinel. Aaron:
 * "Any single expense category — Don't need this one." Deleting the field makes
 * reinstating a rule the accountant declined a visible type change rather than a
 * one-character edit, and the `category_share_high` code went with it.
 */
export const SECOND_CHECK_THRESHOLDS: SecondCheckThresholds = {
  maxExpenseRatio: 0.3,
  maxSingleClaimPence: 500_000, // £5,000
  // Aaron's rule, but nobody has given us the number — see the field's comment.
  minMaterialsClaimedRatio: null,
};
