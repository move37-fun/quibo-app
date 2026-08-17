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
 *  allowance reaches box 25 and reduces box 28 instead (see
 *  lib/recompute/capital-allowance.ts). None of `maxExpenseRatio`,
 *  `maxSingleCategoryRatio` or `maxSingleClaimPence` ever sees it, because none
 *  of them are computed over it. Worth stating plainly because a 100%
 *  first-year allowance on an electric car can be the single largest deduction
 *  this product ever produces — potentially larger than the whole of box 20 —
 *  and whoever eventually flips `SECOND_CHECK_SIGNED_OFF` needs to know the
 *  biggest number on the return sits entirely outside what these thresholds
 *  examine. If a check on capital allowances is ever wanted, it needs its own
 *  rule and its own threshold here, not an assumption that widening these three
 *  would catch it.
 * ----------------------------------------------------------------------------
 */

/**
 * Global gate. While `false`, no second-check flag may reach a customer.
 *
 * Same shape as `RATES_SIGNED_OFF` in config/trade-rates.ts and
 * `BANK_FEED_ENABLED` in config/bank-feed.ts: the dangerous path stays closed
 * by default and opens as a deliberate, reviewable one-line change.
 *
 * CLOSED. The thresholds below are PROVISIONAL — Aaron has not set them (it is
 * listed as his open question in the design). A flag is a message telling a
 * subbie their claim looks aggressive; sending one on a number we invented is
 * worse than sending none at all.
 */
export const SECOND_CHECK_SIGNED_OFF = false;

export interface SecondCheckThresholds {
  /** Total expenses ÷ turnover above which the whole claim is re-asked. */
  maxExpenseRatio: number;
  /** One category ÷ turnover above which that category is re-asked. */
  maxSingleCategoryRatio: number;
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
   */
  minMaterialsClaimedRatio: number;
}

/**
 * PROVISIONAL PLACEHOLDERS — not signed off, and inert while the gate is shut.
 *
 * They exist as concrete numbers rather than TODOs so the rule arithmetic can
 * be tested unconditionally: see lib/recompute/second-check.ts on why a test
 * wrapped in `if (FLAG)` asserts nothing for the whole life of a closed flag.
 * Do not treat them as Aaron's — replace them with his figures when he replies.
 */
export const SECOND_CHECK_THRESHOLDS: SecondCheckThresholds = {
  maxExpenseRatio: 0.6,
  maxSingleCategoryRatio: 0.4,
  maxSingleClaimPence: 500_000, // £5,000
  minMaterialsClaimedRatio: 0.5, // claimed less than half of what they declared
};
