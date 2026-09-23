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
 * A tax year in this module's canonical notation, e.g. "2025/26".
 *
 * Matches `TAX_YEAR` in config/tax-rates.ts and the calculator's own Select. The
 * form-year constants (`SA_PDF_TEMPLATE_VERSION`, `SA103S_FORM_VERSION`) use a
 * DASH for the same year, so both notations are accepted on the way in and
 * canonicalized to the slash — see `canonicalTaxYear`.
 */
export type MileageTaxYear = string;

/**
 * HMRC approved mileage allowance payments for cars and vans, BY TAX YEAR.
 *
 * KEYED BY YEAR, AND THAT KEY IS THE WHOLE POINT OF THIS SHAPE. These rates
 * changed on 6 April 2026: 45p/25p applied for 2025/26 and every year back to
 * 2011/12, and 55p/25p applies from 2026/27 onward. Quibo files 2025/26 returns
 * DURING 2026/27, so gov.uk's live page now displays 55p as the current rate.
 * A flat, year-blind constant would therefore invite a well-intentioned
 * "correction" to 55p that is wrong on every return we actually produce, and
 * nothing in the code or the tests would resist it. Requiring the year at the
 * call site is the defense.
 *
 * 2026/27's figures are DELIBERATELY ABSENT rather than present-but-unsigned.
 * We do not file that year, Aaron has not confirmed those numbers, and an
 * unconfirmed figure sitting in the table is a figure someone can switch on.
 * The year change is documented here in prose, where it warns without arming.
 *
 * TIERED, not banded. 45p applies to the first 10,000 miles and 25p only to the
 * excess. Treating this as a band lookup (one rate for the whole distance)
 * under-claims by £2,000 at 12,000 miles and nothing on the page would show it.
 *
 * MOTORCYCLES (24p) ARE NOT HERE, on purpose. Aaron declined the build on
 * 2026-08-10 ("extremely rare... I don't think it's worth the build") without
 * choosing how a rider is handled instead. Until that is decided, a motorcycle
 * must not silently pick up the car rate — nearly double HMRC's figure, in the
 * over-claiming direction, on a figure the subbie signs.
 */
export const MILEAGE_RATE_TIERS_BY_TAX_YEAR: Readonly<
  Record<MileageTaxYear, readonly MileageTier[]>
> = {
  "2025/26": [
    { throughMiles: 10_000, pencePerMile: 45 },
    { throughMiles: null, pencePerMile: 25 },
  ],
};

/**
 * The tax years whose mileage rates Aaron has confirmed.
 *
 * SIGN-OFF IS PER YEAR, NEVER GLOBAL. Aaron confirmed 45p/25p for 2025/26 on
 * 2026-08-10 ("A - confirmed", "B - confirmed") in reply to the email "Three
 * things to sign off — mileage rates, the method lock, and car capital
 * allowances". That confirmation says nothing about any other year, so adding a
 * year here requires its own reply from him, not an inference from this one.
 *
 * While a year is absent, no mileage AMOUNT may be computed or shown for it.
 * The method choice and the business miles are still asked and still recorded —
 * they are a customer decision, not a regulated figure, and recording them is
 * what makes the method lock work at all. What withholds is the money.
 */
export const MILEAGE_RATES_SIGNED_OFF_TAX_YEARS: readonly MileageTaxYear[] = [
  "2025/26",
];

/**
 * Whether a vehicle that has never been on mileage may be put on it.
 *
 * ⛔ CLOSED (Rich, 22 Sep 2026): "Mileage expenses are no longer supported, all
 * expenses come from bank statements." Mileage is a figure a subbie types from
 * memory, and the whole point of the journey is that every claim traces to a
 * document we hold. So the choice is withdrawn rather than the rates deleted.
 *
 * ⛔ THIS IS NOT A KILL SWITCH FOR MILEAGE THAT ALREADY EXISTS, and that is a
 * rule rather than caution. gov.uk: "Once you use the flat rates for a vehicle,
 * you must continue to do so as long as you use that vehicle for your
 * business." A vehicle already locked to mileage therefore CANNOT be moved to
 * actual costs, so it is still asked for its miles and its claim is still
 * computed. Reading this flag as "no mileage anywhere" would silently
 * reinterpret a locked subbie's claim as actual costs, moving their refund and
 * breaking the rule in the same step.
 *
 * The rates above stay, and stay signed off, because those locked vehicles
 * still need them. `mileageRatesSignedOff` is a different question from this
 * one and neither answers the other.
 *
 * TO REOPEN: flip to true. Nothing else is needed; the question, the lock and
 * the recompute are all still here and all still tested.
 */
export const MILEAGE_OPEN_TO_NEW_VEHICLES = false;

/**
 * Canonicalize a tax year to the slash notation used as the key above.
 *
 * The calculator's Select produces "2025/26" while the form-year constants use
 * "2025-26"; a naive `===` between them rejects the one year we support. Same
 * trap, and the same fix, as `normalizeTaxYear` in app/api/prepared-return/route.ts.
 */
export function canonicalTaxYear(taxYear: string): MileageTaxYear {
  return taxYear.trim().replace("-", "/");
}

/** The confirmed tiers for `taxYear`, or null when we hold none. */
export function mileageRateTiersFor(
  taxYear: string,
): readonly MileageTier[] | null {
  return MILEAGE_RATE_TIERS_BY_TAX_YEAR[canonicalTaxYear(taxYear)] ?? null;
}

/** Whether Aaron has confirmed the mileage rates for `taxYear`. */
export function mileageRatesSignedOff(taxYear: string): boolean {
  return MILEAGE_RATES_SIGNED_OFF_TAX_YEARS.includes(canonicalTaxYear(taxYear));
}

/**
 * The tier arithmetic, INDEPENDENT of the sign-off gate.
 *
 * Split from `mileageClaimPence` so the arithmetic can be asserted
 * unconditionally while the gate is closed — see config/expense-categories.test.ts
 * on why a `if (FLAG) { expect(...) }` guard asserts nothing for its whole useful
 * life. Not for direct use by callers; go through `mileageClaimPence`.
 *
 * Still returns null for a year we hold no tiers for: there is no default year,
 * because a default is exactly how a 2022/23 claim would quietly get 2025/26
 * rates.
 */
export function tieredMileagePence(
  businessMiles: number,
  taxYear: string,
): Pence | null {
  if (!Number.isFinite(businessMiles) || businessMiles < 0) return null;

  const tiers = mileageRateTiersFor(taxYear);
  if (tiers === null) return null;

  let remaining = businessMiles;
  let consumed = 0;
  let total = 0;
  for (const tier of tiers) {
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
 * The mileage claim for `businessMiles` in `taxYear`, or `null` when no claim
 * may be made.
 *
 * THE YEAR IS REQUIRED, not defaulted. A caller that does not know which year it
 * is computing for cannot be trusted with a rate that changed on 6 April 2026,
 * and a compile error is the only reliable way to say so.
 *
 * Returns null rather than 0 for the reason computeSa103sBoxes does: zero is a
 * positive assertion that the claim is nil, null says we are withholding. The
 * gate is checked HERE so there is exactly one door an amount can leave by.
 */
export function mileageClaimPence(
  businessMiles: number,
  taxYear: string,
): Pence | null {
  if (!mileageRatesSignedOff(taxYear)) return null;
  return tieredMileagePence(businessMiles, taxYear);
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
