/**
 * ============================================================================
 *  CAPITAL ALLOWANCES ON A CAR — REGULATED FIGURES AND PER-YEAR SIGN-OFF
 * ============================================================================
 *
 *  THE ONLY CAPITAL-ALLOWANCE CASE THE CASH BASIS LEAVES ALIVE. Aaron ruled on
 *  7 August 2026 that every subbie is on the cash basis, which makes tools,
 *  plant and equipment ordinary expenses in the year they are paid — no
 *  threshold, no AIA, no floor cap. A CAR is the exception, because a car
 *  cannot be expensed under the cash basis at all.
 *
 *  Aaron, 7 Aug 2026 22:52: "if they're on actual costs the capital allowances
 *  on the car itself go in box 25 (not box 23 — cars don't qualify for AIA)."
 *
 *  Rates confirmed 2026-08-10 ("3. All rates agreed"), for a car bought from
 *  April 2021:
 *    - 0 g/km, fully electric — 100% first-year allowance
 *    - 1 to 50 g/km          — main-rate writing-down allowance
 *    - over 50 g/km          — special-rate writing-down allowance, 6%
 *
 *  ⚠️ THE YEAR KEY IS THE WHOLE POINT OF THIS SHAPE, exactly as it is for
 *  MILEAGE_RATE_TIERS_BY_TAX_YEAR. The main rate is 18% for 2025/26 and drops
 *  to 14% from 6 April 2026 for Income Tax. Quibo files 2025/26 returns DURING
 *  2026/27, so gov.uk's live page now displays 14% — and a flat, year-blind
 *  constant would invite a well-intentioned "correction" to 14% that is wrong
 *  on every return we actually produce, with nothing in the code or the tests
 *  to resist it. Requiring the year at the call site is the defence.
 *
 *  2026/27's figures are DELIBERATELY ABSENT rather than present-but-unsigned.
 *  We do not file that year, and an unconfirmed figure sitting in the table is
 *  a figure someone can switch on. The change is documented here in prose,
 *  where it warns without arming.
 *
 *  ⚠️ THE POOL RULE, RECORDED BEFORE IT IS BUILT. A writing-down allowance is a
 *  percentage of the WRITTEN-DOWN VALUE of the pool, not of the purchase price,
 *  and a car with private use sits in its own single-asset pool. The pool is
 *  reduced by the FULL allowance while only the business share is CLAIMED.
 *  Today we compute first-year acquisitions only, where the balance IS the
 *  cost, so the distinction does not yet bite. It is written here because the
 *  obvious later implementation — reducing the pool by the restricted amount —
 *  inflates every subsequent year's allowance, and would reconcile perfectly.
 *
 *  ⚠️ A STATED LIMITATION, INHERITED RATHER THAN CHOSEN HERE: this whole feature
 *  is only ever REACHED when the case has at least one `motor_and_fuel` bank
 *  line (`hasMotorSpend` in lib/live-questions/questions.ts gates the vehicle
 *  roster, and every question in this file's flow — method, acquisition, CO2,
 *  private use — sits behind that roster). A subbie who bought a car this year
 *  but pays for fuel in cash, or whose statement never shows a motor merchant,
 *  is never asked any of these questions, gets no allowance and produces no
 *  withheld reason either — the case looks exactly like one with no car at
 *  all. This is a product decision about the gate itself, not something this
 *  module can fix by computing harder: the fix would be asking the roster
 *  question unconditionally, the way `use_of_home_hours` and
 *  `turnover_declared` already are, and that is out of scope for this file.
 */
import { canonicalTaxYear } from "@/config/live-questions";
import type { Pence } from "@/lib/statement-parse/money";

/** Which CO2 band a car falls in. Decides the rate, and nothing else. */
export type Co2Band = "zero_emission" | "low_emission" | "high_emission";

export interface CapitalAllowanceRates {
  /** 0 g/km — a 100% first-year allowance, so the whole cost in year one. */
  zeroEmission: number;
  /** 1–50 g/km — the MAIN-rate WDA. 18% for 2025/26; 14% from 6 April 2026. */
  lowEmission: number;
  /** over 50 g/km — the SPECIAL-rate WDA. */
  highEmission: number;
}

/**
 * The confirmed rates, BY TAX YEAR. See the header for why the key is not
 * optional and why 2026/27 is absent rather than present-and-unsigned.
 */
export const CAPITAL_ALLOWANCE_RATES_BY_TAX_YEAR: Readonly<
  Record<string, CapitalAllowanceRates>
> = {
  "2025/26": { zeroEmission: 1, lowEmission: 0.18, highEmission: 0.06 },
};

/**
 * The tax years whose capital-allowance rates Aaron has confirmed.
 *
 * SIGN-OFF IS PER YEAR, NEVER GLOBAL — the same discipline as
 * MILEAGE_RATES_SIGNED_OFF_TAX_YEARS. His 2026-08-10 reply ("3. All rates
 * agreed") was about 2025/26 and says nothing about any other year, so adding
 * a year here requires its own reply from him, not an inference from this one.
 */
export const CAPITAL_ALLOWANCE_RATES_SIGNED_OFF_TAX_YEARS: readonly string[] = [
  "2025/26",
];

/**
 * The band for a CO2 figure, or null when the figure is unusable.
 *
 * Null rather than a fallback band: every band yields a claimable amount, so
 * guessing one for a negative or non-finite input would put a figure on a
 * return that nobody supplied. The 1–50 boundary is exact — 50 is main rate,
 * 51 is special rate, and confusing them costs three times the allowance.
 */
export function co2Band(gramsPerKm: number): Co2Band | null {
  if (!Number.isFinite(gramsPerKm) || gramsPerKm < 0) return null;
  if (gramsPerKm === 0) return "zero_emission";
  return gramsPerKm <= 50 ? "low_emission" : "high_emission";
}

/**
 * The rate for a band in a year, INDEPENDENT of the sign-off gate.
 *
 * Split from `capitalAllowancePence` so the arithmetic can be asserted
 * unconditionally while a year's gate is shut — see
 * config/expense-categories.test.ts on why an `if (FLAG) { expect(...) }` guard
 * asserts nothing for its whole useful life. Not for direct use by callers.
 */
export function capitalAllowanceRateFor(
  band: Co2Band,
  taxYear: string,
): number | null {
  const rates = CAPITAL_ALLOWANCE_RATES_BY_TAX_YEAR[canonicalTaxYear(taxYear)];
  if (rates === undefined) return null;
  if (band === "zero_emission") return rates.zeroEmission;
  return band === "low_emission" ? rates.lowEmission : rates.highEmission;
}

/** Whether Aaron has confirmed the capital-allowance rates for `taxYear`. */
export function capitalAllowanceRatesSignedOff(taxYear: string): boolean {
  return CAPITAL_ALLOWANCE_RATES_SIGNED_OFF_TAX_YEARS.includes(
    canonicalTaxYear(taxYear),
  );
}

/**
 * The allowance claimable on a car, or `null` when no claim may be made.
 *
 * THE ONE DOOR an amount leaves by, the same role `mileageClaimPence` plays for
 * mileage: the per-year sign-off is checked HERE so re-opening a year can never
 * leave one surface claiming while another withholds.
 *
 * Null is NOT zero. Zero is a real answer — a wholly private car earns no
 * allowance, and that is a decided nil. Null says we are declining to place a
 * figure at all.
 *
 * FIRST-YEAR ACQUISITIONS ONLY is enforced by the CALLER, not here: this
 * function is given a cost, and in the year of acquisition the pool balance IS
 * the cost. See lib/recompute/capital-allowance.ts.
 */
export function capitalAllowancePence(
  costPence: Pence,
  gramsPerKm: number,
  privateUsePercent: number,
  taxYear: string,
): Pence | null {
  if (!capitalAllowanceRatesSignedOff(taxYear)) return null;
  if (!Number.isInteger(costPence) || costPence < 0) return null;
  if (
    !Number.isFinite(privateUsePercent) ||
    privateUsePercent < 0 ||
    privateUsePercent > 100
  ) {
    return null;
  }

  const band = co2Band(gramsPerKm);
  if (band === null) return null;

  const rate = capitalAllowanceRateFor(band, taxYear);
  if (rate === null) return null;

  // The FULL allowance reduces the pool; only the BUSINESS share is claimed.
  // Only the claimed half is returned today — see the header on why the
  // distinction is recorded before the pool exists.
  const full = Math.round(costPence * rate);
  return Math.round((full * (100 - privateUsePercent)) / 100);
}
