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
 *  rule as CATEGORIZE_LEAK_MARKERS and RECONCILIATION_LEAK_MARKERS, and sharper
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
 * EVERY THRESHOLD IS NOW HIS. The materials tolerance was the last one that was
 * ours and inert; he set it on 2026-08-21 ("anything below what's on the CIS
 * statement is just a warning") and it fires on any shortfall — see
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
   * ⚠️ SET TO 1.0 ON AARON'S ANSWER OF 2026-08-21, WHICH MEANS *ANY* SHORTFALL ASKS.
   * He was asked for a percentage and declined to give one:
   *
   *   "This shouldn't really cause the client too much of a problem if we do ask.
   *    Let's say anything below what's on the CIS statement is just a warning, and
   *    they can either accept it and move on or correct it."
   *
   * So the tolerance is zero. `claimed / declared < 1.0` fires on a £1 shortfall and
   * NOT on an exact match, which is exactly what he described.
   *
   * ⚠️ HE WAS TOLD THE COUNTER-ARGUMENT AND OVERRULED IT — do not "restore" it as a
   * correction. This comment used to argue that a tolerance was REQUIRED, because
   * some shortfall is normal and innocent (VAT, a merchant paid in cash, materials
   * bought in a different tax year, or a contractor who printed a materials figure
   * when there were none at all — his own point, that it is sometimes shown purely
   * so tax is not stopped at source) and a strict test "would fire on almost every
   * honest case and train people to click past the check". That reasoning was put to
   * him verbatim, with those examples, and his answer was the strict test anyway.
   * The judgement is his to make; the alarm-fatigue risk is real and unresolved, so
   * if the flag proves noisy against real categorised data, that is a finding to take
   * BACK to him rather than a licence to invent a tolerance he did not give.
   *
   * WHY A ZERO TOLERANCE IS THE SAFE DIRECTION HERE, unlike everywhere else in this
   * file. This is the one flag pointing at money the subbie is OWED rather than at an
   * over-claim: someone who believes the materials figure on their CIS statement
   * already claimed itself quietly leaves real invoiced costs out. Over-firing costs
   * them a click; under-firing costs them the relief. Every other rule here runs the
   * other way, which is why his answer reads as generous rather than careless.
   *
   * NOTHING ELSE CHANGES TO MAKE IT A "WARNING". His "accept it and move on or
   * correct it" is already how every flag behaves: `POST /api/dashboard/authorize`
   * 409s once and then accepts the code in `acknowledgedFlagCodes`. A flag has never
   * blocked a return, so no mechanism moved when this switched on.
   */
  minMaterialsClaimedRatio: number | null;
}

/**
 * AARON'S FIGURES — the first two from 2026-08-18, the materials tolerance from
 * 2026-08-21. None of the three is ours.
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
  // 1.0 = any shortfall at all asks. HIS number, 2026-08-21 — see the field's comment
  // for the counter-argument he was given and overruled.
  minMaterialsClaimedRatio: 1.0,
};
