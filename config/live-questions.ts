/**
 * ============================================================================
 *  LIVE QUESTIONS — REGULATED CONTENT AND SIGN-OFF GATE
 * ============================================================================
 *
 *  Figures and customer-facing wording that state or imply a tax rule. Same
 *  posture as config/expense-categories.ts: regulated content is data behind a
 *  named gate, reviewable as a document, never prose buried in a component.
 */
import type { Pence } from "@/lib/statement-parse/money";

/** One HMRC mileage tier. `throughMiles` null means open-ended. */
export interface MileageTier {
  /** Cumulative mileage this tier extends to; null = no upper bound. */
  throughMiles: number | null;
  pencePerMile: number;
}

/**
 * HMRC approved mileage allowance payments for cars and vans.
 *
 * FIGURES SOURCED FROM gov.uk, NOT FROM AARON, and his confirmation is
 * OUTSTANDING — see the Things task "Get Aaron to confirm the mileage rates and
 * the method-lock switching rule". Same posture as USE_OF_HOME_FLAT_RATE_BANDS.
 *
 * TIERED, not banded. 45p applies to the first 10,000 miles and 25p only to the
 * excess. Treating this as a band lookup (one rate for the whole distance)
 * under-claims by £2,000 at 12,000 miles and nothing on the page would show it.
 */
export const MILEAGE_RATE_TIERS: readonly MileageTier[] = [
  { throughMiles: 10_000, pencePerMile: 45 },
  { throughMiles: null, pencePerMile: 25 },
];

/**
 * Global gate. While false, no mileage AMOUNT may be computed or shown.
 *
 * The method choice and the business miles are still asked and still recorded —
 * they are a customer decision, not a regulated figure, and recording them is
 * what makes the method lock work at all. What withholds is the money.
 */
export const MILEAGE_RATES_SIGNED_OFF = false;

/**
 * The tier arithmetic, INDEPENDENT of the sign-off gate.
 *
 * Split from `mileageClaimPence` so the maths can be asserted unconditionally
 * while the gate is closed — see config/expense-categories.test.ts on why a
 * `if (FLAG) { expect(...) }` guard asserts nothing for its whole useful life.
 * Not for direct use by callers; go through `mileageClaimPence`.
 */
export function tieredMileagePence(businessMiles: number): Pence | null {
  if (!Number.isFinite(businessMiles) || businessMiles < 0) return null;

  let remaining = businessMiles;
  let consumed = 0;
  let total = 0;
  for (const tier of MILEAGE_RATE_TIERS) {
    if (remaining <= 0) break;
    const span =
      tier.throughMiles === null
        ? remaining
        : Math.min(remaining, tier.throughMiles - consumed);
    total += span * tier.pencePerMile;
    consumed += span;
    remaining -= span;
  }
  return Math.round(total);
}

/**
 * The mileage claim for `businessMiles`, or `null` when no claim may be made.
 *
 * Returns null rather than 0 for the reason computeSa103sBoxes does: zero is a
 * positive assertion that the claim is nil, null says we are withholding. The
 * gate is checked HERE so there is exactly one door an amount can leave by.
 */
export function mileageClaimPence(businessMiles: number): Pence | null {
  if (!MILEAGE_RATES_SIGNED_OFF) return null;
  return tieredMileagePence(businessMiles);
}

/**
 * Narratives that mean "cash left the account" rather than "a merchant was paid".
 *
 * ANCHORED AND SPECIFIC, inheriting the NEVER_ALLOWABLE lesson exactly: a bare
 * "cash" matches Cash Converters and Cashflow Solutions Ltd. Matched against both
 * the normalised merchant key and the raw narrative (exampleDescription) with `includes`.
 *
 * Error directions are mild both ways here. A false positive asks a cash
 * question about a real merchant (friction). A false negative asks "what does
 * this merchant sell?" about an ATM, which the customer skips — so it
 * under-claims, the safe direction.
 */
export const CASH_WITHDRAWAL_MARKERS: readonly string[] = [
  "cash withdrawal",
  "counter withdrawal",
  "atm withdrawal",
  "cashpoint",
  "link atm",
  "cash machine",
];

/**
 * Aaron's phone private-use steer, shown as GUIDANCE and never prefilled.
 *
 * Prefilling a regulated typical value means the customer accepts a default and
 * the apportionment becomes ours — which is what "we are software not agents"
 * forbids. Display only.
 */
export const PHONE_PRIVATE_USE_GUIDANCE =
  "Most people using a phone for work put personal use at around 10%.";
