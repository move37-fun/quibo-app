/**
 * ============================================================================
 *  TAX RATES & RULES — SINGLE SOURCE OF TRUTH
 * ============================================================================
 *
 *  Everything the calculation engine needs lives in this one file: income tax
 *  bands, Class 4 NIC thresholds/rates, the personal allowance, the default
 *  CIS deduction rate, and the per-trade average expense percentages.
 *
 *  Change a number here and the whole app updates. The engine imports from
 *  this file and contains NO hard-coded figures of its own.
 *
 *  ----------------------------------------------------------------------------
 *  STATUS: accountant-signed-off for the 2025/26 tax year (Aaron).
 *  ----------------------------------------------------------------------------
 *  The income-tax bands, Class 4 NIC thresholds/rates and personal allowance
 *  are the confirmed HMRC 2025/26 figures. The per-trade expense averages are
 *  accountant-endorsed. Output is still an ESTIMATE and the UI says so
 *  ("Estimate — confirm before you file.").
 */

/** A marginal tax band. `from` is the lower bound of taxable income it applies
 *  to (inclusive); `to` is the upper bound (exclusive). `to: null` = no cap. */
export interface TaxBand {
  /** Lower bound of taxable income this rate applies from (£, inclusive). */
  from: number;
  /** Upper bound (£, exclusive). `null` means "and above". */
  to: number | null;
  /** Marginal rate as a fraction (0.20 = 20%). */
  rate: number;
}

/** The tax year these figures represent. Display-only. */
export const TAX_YEAR = "2025/26";

/**
 * The four years a subbie can claim for, most recent first (four years back).
 *
 * ⚠️ NO LONGER A SELECTOR. The calculator's tax-year question was removed on
 * 2026-09-02 (Rich: "just assume it's this year"), so nothing in the UI offers this
 * list any more — it is a pure VALIDATOR for a year arriving from outside the type
 * system: `lib/calculator/resume.ts` (a restored sessionStorage value) and
 * `app/api/leads/route.ts` (a request body). The container holds `TAX_YEAR` and
 * capture records it as `tax_year_source: "assumed"`, never `"stated"`.
 *
 * It was CAPTURE-ONLY even when it was a selector — `calculateRefund` has always used
 * the signed-off `TAX_YEAR` rates above whatever the lead said — so removing the
 * question cost the estimate nothing.
 *
 * ⚠️ Only the FIRST entry can be prepared or recomputed. `public/hmrc/` holds one form
 * year and `SA103S_BOX_MAP` is signed off for that year alone, so the other three
 * REFUSE downstream: by API a 400, and through the UI `PrepareReturnForm` says so
 * before collecting any PII. Listing four years here is not a claim we can serve them.
 *
 * The FIRST entry is the latest year, which is what `TAX_YEAR` is — the two are the
 * same value on purpose, so "the latest year" has one definition.
 */
export const TAX_YEAR_OPTIONS = [
  TAX_YEAR,
  "2024/25",
  "2023/24",
  "2022/23",
] as const;

/**
 * Is this unknown value one of the tax years we offer?
 *
 * The single runtime check behind `TAX_YEAR_OPTIONS`, shared by the two places a year
 * arrives from outside the type system: a restored sessionStorage payload
 * (lib/calculator/resume.ts) and a request body (app/api/leads/route.ts). It matters
 * more than it used to — `leads.tax_year` is NOT NULL and mandatory at capture, and
 * the admin categorise route stamps it onto every `categorise_proposals` row, so a
 * year off this list would be an unusable claim about which year's rules apply rather
 * than harmless display metadata.
 *
 * Narrows to `string`, not to the literal union: `Lead.taxYear` and the calculator's
 * `useState<string>` are both plain strings by deliberate choice (see resume.ts), and
 * a union here would force a cast at every call site instead of removing one.
 */
export function isTaxYearOption(value: unknown): value is string {
  return (TAX_YEAR_OPTIONS as readonly unknown[]).includes(value);
}

/**
 * Personal allowance — the slice of profit taxed at 0% before income tax bands
 * apply. (Note: in reality this tapers away above £100k of income; the engine
 * treats it as flat because our users are well below that threshold.)
 *
 * 2025/26 confirmed: £12,570 (frozen through to April 2028).
 *
 * ⚠️ RESERVED, UK-WIDE — the same £12,570 applies to a Scottish taxpayer. Only the
 * BANDS above the allowance are devolved, which is why SCOTTISH_INCOME_TAX_BANDS
 * subtracts this very figure to express itself against taxable income.
 */
export const PERSONAL_ALLOWANCE = 12_570;

/**
 * Which income tax regime applies to the subbie. Income tax on non-savings,
 * non-dividend income is DEVOLVED to Scotland, so a Scottish taxpayer is charged
 * against a different band table entirely (six bands, not three).
 *
 * "rest_of_uk" covers England, Wales and Northern Ireland. Wales has the power to
 * set its own rates but currently matches rUK exactly, so it needs no table of its
 * own — see `incomeTaxBandsFor`.
 *
 * Status is set by where the subbie's MAIN HOME is, not where they work: a subbie
 * living in Carlisle and working in Glasgow is a rest-of-UK taxpayer. That is why
 * the calculator asks rather than inferring it from the pSEO town.
 */
export type TaxRegion = "rest_of_uk" | "scotland";

/** The regime assumed when the subbie hasn't told us. Keeps every existing call site
 *  (and every stored session written before the question existed) on rUK bands. */
export const DEFAULT_TAX_REGION: TaxRegion = "rest_of_uk";

/**
 * The regions we can compute for, with their display copy.
 *
 * ⚠️ NOT offered by the calculator any more. The region question was removed from the
 * input step on 2026-09-03 (Gabriel: the calculator asks ONE question, and the default
 * home is England/Wales/NI), so the ESTIMATE is computed on rest-of-UK bands for
 * everyone — defensible, because it is an estimate and that is much the larger
 * population. What is NOT defensible is carrying the default into a signed SA100, so
 * `PrepareReturnForm` asks the question itself, before collecting any PII, and refuses
 * rather than preparing a return we cannot compute.
 *
 * This list is now consumed by that form and as a VALIDATOR for a restored
 * sessionStorage `region` in lib/calculator/resume.ts — same reason as
 * TAX_YEAR_OPTIONS: validate a value from outside the type system without importing
 * from a "use client" module or duplicating the list.
 *
 * ⚠️ Consequence worth knowing: `calc_region_gate` can no longer fire from the
 * estimate, so Scottish demand stops appearing in the calculator's events and surfaces
 * at the SA100 step instead. `RegionGateStep` and the `region` step are KEPT, not
 * deleted — `estimateFrom` still returns `kind: "region"` for an unsupported region,
 * so the guard relights the moment anything passes a region again.
 */
export const TAX_REGION_OPTIONS: readonly {
  value: TaxRegion;
  label: string;
}[] = [
  { value: "rest_of_uk", label: "England, Wales or Northern Ireland" },
  { value: "scotland", label: "Scotland" },
] as const;

/**
 * Is this unknown value one of the regions we offer?
 *
 * A type guard, so callers narrow to `TaxRegion` instead of casting. Used wherever
 * a region arrives from outside the type system — a restored sessionStorage payload
 * (lib/calculator/resume.ts) and a request body (app/api/leads/route.ts) — so an
 * unrecognised string can never reach the engine or the database.
 */
export function isTaxRegion(value: unknown): value is TaxRegion {
  return TAX_REGION_OPTIONS.some((option) => option.value === value);
}

/**
 * Income tax bands for a REST-OF-UK taxpayer (England/Wales/NI), expressed against
 * TAXABLE INCOME (i.e. profit *after* the personal allowance has been removed).
 * `from` therefore starts at 0.
 *
 * ⚠️ Not the whole story any more — a Scottish taxpayer uses
 * SCOTTISH_INCOME_TAX_BANDS. Read the table through `incomeTaxBandsFor(region)`
 * rather than importing this constant directly, or Scotland silently gets rUK rates.
 *
 * 2025/26 confirmed figures:
 *  - basic 20% on the first £37,700 of taxable income
 *  - higher 40% from £37,700 up to £112,570 (= £125,140 gross − £12,570 PA)
 *  - additional 45% above £112,570
 */
export const INCOME_TAX_BANDS: readonly TaxBand[] = [
  { from: 0, to: 37_700, rate: 0.2 }, // Basic rate
  { from: 37_700, to: 112_570, rate: 0.4 }, // Higher rate (£50,270 − £12,570 PA)
  { from: 112_570, to: null, rate: 0.45 }, // Additional rate (£125,140 − £12,570 PA)
] as const;

/**
 * Gate on the Scottish band table below. **CLOSED.**
 *
 * The ONE-LINE ROLLBACK, now exercised: with this `false`, every Scottish taxpayer
 * falls back to the rUK table — the band behaviour that shipped before this feature.
 * Unlike RATES_SIGNED_OFF in config/trade-rates.ts this shipped OPEN, by explicit
 * product decision and alone among the regulated figures, and was closed again on
 * 2026-08-12 after Aaron declined to confirm the table: "I don't know Scottish or
 * Welsh rules so it would be best to stick to uk taxpayers only for now. We can
 * build the others out later if we want to go into those markets, that would be
 * Richs call." (11 Aug 2026.)
 *
 * That is a DECLINED sign-off, not a pending one, so it does not reopen when he next
 * replies. Nor is it waiting on Rich: the product decision was taken on 2026-08-12 to
 * serve the REST-OF-UK market only (England, Wales and NI — Wales matches rUK exactly),
 * with no Scottish build-out planned, so Rich was deliberately never asked. Reopening
 * is therefore two decisions away, not one: a market decision to serve Scotland at all,
 * and then an accountant who will vouch for the table. Neither is in progress.
 *
 * These figures never reached a real customer. They were live on staging only; the
 * develop→main release that would have carried them to production was never merged.
 *
 * ⚠️ Closing this is still not cost-free, and the cost runs against the subbie: a
 * Scottish taxpayer above £30,318 of profit is charged rUK tax, which understates tax
 * due and therefore OVERSTATES the refund (£428 too much at £45,000 of profit). Every
 * other default in the estimator is deliberately conservative; this one is not. Note
 * this is the PRE-EXISTING behaviour rather than a regression — production has always
 * priced Scottish subbies this way — and it is accepted because an unconfirmed
 * regulated figure is the larger risk. Flip back only on written confirmation.
 */
export const SCOTTISH_RATES_SIGNED_OFF = false;

/**
 * Income tax bands for a SCOTTISH taxpayer, 2025/26. Same convention as
 * INCOME_TAX_BANDS: expressed against taxable income, `to` exclusive, so each
 * band's `to` is its upper GROSS bound minus the £12,570 personal allowance.
 *
 * Sources (they agree exactly):
 *  - https://www.gov.uk/scottish-income-tax/2025-to-2026-tax-year
 *  - https://www.gov.scot/publications/scottish-income-tax-rates-and-bands/pages/proposed-rates-and-bands-2025-to-2026/
 *
 * Only non-savings, non-dividend income is devolved — which is all a CIS subbie's
 * trading profit is, so the whole profit runs through this table.
 *
 * ⚠️ INERT, AND NOT PENDING WORK: SCOTTISH_RATES_SIGNED_OFF is `false`, so
 * `incomeTaxBandsFor` never returns this table and no estimate is computed from it.
 * The product serves the rest-of-UK market only and there is no Scottish build-out
 * planned, so do not read this table as a half-finished feature waiting to be wired.
 *
 * Kept rather than deleted for two reasons: the figures are cited per band, so the
 * research is not worth re-doing if the market decision ever changes; and the tests
 * measuring it against the rUK table are what document the £428 the estimator
 * over-promises a Scottish subbie. Delete this table and that known limitation stops
 * being measured. Cited is not confirmed — see the gate above.
 */
export const SCOTTISH_INCOME_TAX_BANDS: readonly TaxBand[] = [
  { from: 0, to: 2_827, rate: 0.19 }, // Starter (gross £12,571–£15,397)
  { from: 2_827, to: 14_921, rate: 0.2 }, // Basic (gross £15,398–£27,491)
  { from: 14_921, to: 31_092, rate: 0.21 }, // Intermediate (gross £27,492–£43,662)
  { from: 31_092, to: 62_430, rate: 0.42 }, // Higher (gross £43,663–£75,000)
  { from: 62_430, to: 112_570, rate: 0.45 }, // Advanced (gross £75,001–£125,140)
  { from: 112_570, to: null, rate: 0.48 }, // Top (gross above £125,140)
] as const;

/**
 * THE sanctioned way to get an income tax band table. Callers pass a region and
 * never touch the tables directly, so a new regime can't be half-wired.
 *
 * Falls back to the rUK table both for a rest-of-UK taxpayer and whenever the
 * Scottish gate is closed — the fallback direction is deliberate: rUK rates are the
 * long-standing signed-off figures, so a closed gate degrades to the behaviour that
 * shipped before Scotland existed rather than to no answer at all.
 */
export function incomeTaxBandsFor(region: TaxRegion): readonly TaxBand[] {
  if (region !== "scotland") return INCOME_TAX_BANDS;
  if (!SCOTTISH_RATES_SIGNED_OFF) return INCOME_TAX_BANDS;
  return SCOTTISH_INCOME_TAX_BANDS;
}

/**
 * Can we produce a figure for this region AT ALL?
 *
 * THE single predicate behind every "we don't cover you" refusal — the calculator's
 * region gate (lib/calculator/resume.ts) and the prepared-return route both consult
 * it, and nothing hard-codes `region === "scotland"` anywhere else.
 *
 * DERIVED from SCOTTISH_RATES_SIGNED_OFF rather than being a second constant, which
 * is the whole point. Two independent switches could disagree, and the dangerous
 * disagreement is silent: refusing to estimate for a Scottish subbie while still
 * preparing them a return computed on rUK bands. Deriving it means re-opening
 * Scotland stays the one-line flip the gate advertises, and re-opens both surfaces
 * together or neither.
 *
 * Note the asymmetry with `incomeTaxBandsFor`, which is deliberate. That function
 * degrades a closed gate to rUK bands so a caller always gets *an* answer; this one
 * exists so the customer-facing surfaces can decline to answer instead. Falling back
 * to rUK bands is right for an internal helper and wrong for a subbie who has just
 * told us they live in Scotland — the estimate would be plausible, quietly generous,
 * and impossible to spot by eye (see the £428 on the gate above).
 *
 * Generalises correctly: Wales has the power to set its own rates and currently
 * matches rUK exactly, so if it ever diverges it gets a table, a gate and this
 * predicate — not a second `if`.
 */
export function isSupportedTaxRegion(region: TaxRegion): boolean {
  if (region !== "scotland") return true;
  return SCOTTISH_RATES_SIGNED_OFF;
}

/**
 * Class 4 National Insurance — charged on PROFIT (not on taxable income).
 * Bands are expressed against profit directly, so the first band starts at the
 * lower profits limit.
 *
 * 2025/26 confirmed: 6% main rate between the £12,570 lower profits limit and
 * the £50,270 upper profits limit, 2% above. Profit below £12,570 is implicitly
 * unNIC'd — `applyBands` only charges the slice above each band's `from`.
 *
 * ⚠️ RESERVED, UK-WIDE — deliberately NOT region-aware. National Insurance is not
 * devolved, so a Scottish taxpayer pays exactly these rates on exactly these
 * thresholds. There is no Scottish NIC table to add; giving this one a `TaxRegion`
 * parameter would be inventing a tax that doesn't exist.
 */
export const CLASS4_NIC_BANDS: readonly TaxBand[] = [
  { from: 12_570, to: 50_270, rate: 0.06 }, // Main rate (lower → upper profits limit)
  { from: 50_270, to: null, rate: 0.02 }, // Above upper profits limit
] as const;

/**
 * Default CIS deduction rate. Contractors withhold 20% from a *registered*
 * subcontractor's labour, 30% if the subcontractor is unverified. We default to
 * the registered 20% rate. The user can override with the actual amount
 * deducted, but a user-entered figure is capped at 30% of the labour base in the
 * engine (nothing above the unverified rate is plausible) — see
 * `calculateRefund` in lib/engine/calculator.ts.
 */
export const DEFAULT_CIS_RATE = 0.2;

/**
 * The higher CIS deduction rate, withheld from an UNVERIFIED subcontractor —
 * one the contractor could not match against HMRC's records.
 *
 * Named here because two places need it and both previously carried a bare
 * `0.3`: the engine's plausibility clamp on a user-entered CIS figure
 * (`calculateRefund` in lib/engine/calculator.ts) and the CIS statement
 * reconciliation gate (lib/statement-parse/cis-statement.ts), which rejects a
 * printed rate that is neither this nor DEFAULT_CIS_RATE. A tax figure repeated
 * as a literal in two modules is one edit away from disagreeing with itself, and
 * this file is meant to be the only place such a number lives.
 */
export const CIS_UNVERIFIED_RATE = 0.3;

/**
 * Gross-up factor turning the monthly pay a subbie ACTUALLY RECEIVES into the
 * annual figure before CIS — which is what the engine works on.
 *
 * The calculator asks one question, "What's your average monthly pay?",
 * because the year's pay before deductions is not a number anyone knows off the
 * top of their head. What a subbie does know is the money that lands in their
 * bank, and that is NET of the contractor's CIS deduction, so it has to be
 * grossed up before it means anything to `calculateRefund`.
 *
 * ⚠️ THE EXACT INVERSE, ON AARON'S RULING (4 Sep 2026) — do NOT "restore" the
 * conservative reading. CIS is withheld as a percentage OF GROSS, so recovering
 * gross from net is `net / (1 − rate)`: £3,000 a month is £45,000 a year. We
 * shipped `net × (1 + rate)` (£43,200) on purpose, from Rich's arithmetic on the
 * 2026-09-02 call, because it understates gross and so under-promises a number
 * that ends up in a paid advertisement. Asked to confirm the choice, Aaron ruled
 * against us — "Divide by 0.8 so £45k is correct assuming all was subject to CIS
 * tax" — and Rich agreed in the same thread ("£45k"). The advertised refund
 * therefore rises slightly (≈£3,484 → ≈£3,493 at a plumber's default expense
 * rate): the under-promise was knowingly traded for the arithmetic our accountant
 * will sign.
 *
 * ⚠️ HIS RULING CARRIES A CAVEAT — "assuming all was subject to CIS tax". A subbie
 * with non-CIS work in the same month has a real gross HIGHER than this recovers,
 * so nothing here reconstructs an actual gross; it stays an estimate.
 *
 * ⚠️ IT ALSO MOVES THE VAT GATE. The monthly pay that reaches the £90,000
 * threshold is now £6,000, not £6,250 (£90,000 × 0.8 ÷ 12), so a subbie between
 * the two is newly gated instead of estimated for. That is a live behaviour
 * change, not a rounding artefact.
 *
 * Derived from DEFAULT_CIS_RATE rather than written as a literal so the two can
 * never drift apart — both readings are expressible from that single rate.
 */
export const MONTHLY_GROSS_UP_FACTOR = 1 / (1 - DEFAULT_CIS_RATE);

/**
 * Annual pay before CIS, derived from the monthly pay received.
 *
 * Rounded to whole pence, because the engine and every figure shown on screen are
 * money: £3,333.33 a month must not arrive as £47,999.995000000004. Rounding here
 * rather than at each call site keeps one answer for one input.
 */
export function annualGrossFromMonthlyNet(monthlyNet: number): number {
  return Math.round(monthlyNet * 12 * MONTHLY_GROSS_UP_FACTOR * 100) / 100;
}

/**
 * Width of the estimate range, as a fraction either side of the central
 * estimate. 0.1 => we show [central − 10%, central + 10%]. This is a crude
 * band for "we are not certain; here is a sensible range".
 */
export const ESTIMATE_RANGE_SPREAD = 0.1;

/**
 * ILLUSTRATIVE multi-year band. NOT a tax calculation: it multiplies the
 * single-year estimate midpoint to sketch a rough 3–4 year total so a user can
 * judge whether a claim is worth pursuing. Shown beneath the single-year
 * headline, clearly framed as illustrative. Fully config-controlled so it can be
 * re-tuned or switched off here without touching the engine.
 */
export const multiYearBand = {
  enabled: true, // master on/off — flip to false to hide the band entirely
  multiplier: 4, // ×4 — full claimable window (Aaron confirmed 4 years claimable)
  spread: 0.15, // ±15% around the multiplied midpoint (wider than single-year ±10%
  // because the other years are genuinely unknown)
  roundTo: 100, // round band bounds to nearest £100 for a clean "£X,X00" look
} as const;

/**
 * Soft LOW-FIGURE NUDGE — a presentation steer, NOT a tax gate or a hard floor.
 * The single-year estimate is shown free before the customer pays anything, so
 * we never hide or block a low claim; we only add an honest, subordinate note
 * when the figure is low so we don't oversell a marginal claim. Fully tunable.
 */
export const lowFigureNudge = {
  enabled: true, // on/off for the soft nudge
  thresholdGBP: 300, // show the nudge when the single-year estimate is below this
  // which single-year bound triggers it. Widened to the union (not narrowed by
  // `as const`) so Aaron can switch it to any of the three without a type error.
  basis: "midpoint" as "low" | "midpoint" | "high",
} as const;

/**
 * Ceiling on any DEFAULTED expense rate. A policy limit, not a tax rule: 25% is
 * the highest trade-average we're willing to assume on a subbie's behalf when
 * they haven't told us their real expenses. It matches the signed-off pSEO
 * figures in config/trade-rates.ts, which already caps roofer/brickie/
 * groundworker at 0.25 — this constant stops the engine's own table (and any
 * caller-supplied `expenseRate`) from drifting above that agreed figure.
 *
 * Enforced in `calculateRefund` (lib/engine/calculator.ts), which clamps the
 * resolved default rate. It does NOT apply to a user-entered `annualExpenses`
 * figure: those are the subbie's real costs and are theirs to state.
 *
 * Direction of travel: a lower expense rate means higher profit => more tax due
 * => a SMALLER refund estimate. The cap can only ever under-promise.
 */
export const MAX_DEFAULT_EXPENSE_RATE = 0.25;

/**
 * Per-trade AVERAGE annual expenses as a fraction of total income. Used only
 * when the user doesn't enter their own expenses. Deliberately conservative
 * (lower expenses => lower refund estimate => we under-promise).
 *
 * Accountant-endorsed: ~20% is safe, and MAX_DEFAULT_EXPENSE_RATE (25%) is the
 * ceiling we assume on a subbie's behalf — anything above that is riskier and is
 * clamped by the engine. Every value below must stay at or under that ceiling —
 * lib/engine/calculator.test.ts fails the build otherwise.
 */
export const TRADE_EXPENSE_RATES: Record<string, number> = {
  plumber: 0.25,
  electrician: 0.22,
  roofer: 0.25,
  brickie: 0.25,
  groundworker: 0.25,
};

/** Fallback expense rate for any trade missing from the table above. */
export const DEFAULT_EXPENSE_RATE = 0.25;

/**
 * VAT registration threshold (£90,000, current since April 2024). This is a
 * FORM-LAYER gate, NOT used by the calculation engine: a subcontractor paid at
 * or above this is in VAT-registration territory and out of scope for the
 * estimator, so the calculator shows a "speak to us" state instead of a range.
 * Kept here so every statutory figure lives in one file. See the £90k gate in
 * components/Calculator.tsx.
 */
export const VAT_REGISTRATION_THRESHOLD = 90_000;
