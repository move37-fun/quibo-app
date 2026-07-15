// HARD BOUNDARY — Aaron-owned tax-correctness artifact.
// The SA103S box NUMBERS below are PROVISIONAL placeholders and must be confirmed by
// Aaron against the current SA103S form before HMRC_BOXES_SIGNED_OFF is flipped to true.
// Aaron cannot open .ts files — send him the mapping as a plain table for sign-off.
// Do not present these numbers to users as final while the flag is false.

/**
 * ============================================================================
 *  SA103S BOX MAPPING — SIGN-OFF GATE
 * ============================================================================
 *
 *  The box-by-box HMRC self-assessment assist tells a subbie which Quibo figure
 *  goes in which numbered box of the HMRC SA103S (Self-employment, short) form so
 *  they can fill in the real HMRC online form themselves. We never submit and
 *  collect no new PII — the assist works purely from the engine's RefundBreakdown.
 *
 *  WHICH figure maps to WHICH box number is a regulated, Aaron-owned decision,
 *  exactly like the trade rates (config/trade-rates.ts) and the declaration copy
 *  (config/declaration.ts). It lives here behind a sign-off gate, mirroring the
 *  `RATES_SIGNED_OFF` pattern. Ship with box numbers as `TODO(aaron)` placeholders
 *  and the flag `false`; the UI must not present the numbers as final until Aaron
 *  signs off.
 *
 *  ----------------------------------------------------------------------------
 *  GOING LIVE (once Aaron confirms against the current SA103S):
 *    1. Replace each `TODO(aaron)` box value below with the confirmed box number.
 *    2. Flip `HMRC_BOXES_SIGNED_OFF` to `true`.
 *  Until step 2, the assist renders each row with a "box number to be confirmed"
 *  state instead of a number.
 *  ----------------------------------------------------------------------------
 */

/**
 * Global gate. While `false`, the box guide shows a "numbers being finalised"
 * notice and a "box number to be confirmed" state on every row — never a box
 * number. Flipping this to `true` (with the numbers filled in above) is the
 * one-line go-live change. Mirrors `RATES_SIGNED_OFF`.
 */
export const HMRC_BOXES_SIGNED_OFF = false;

/**
 * The SA103S form year this mapping is valid for. Box numbering can shift between
 * form years, so a mapping is tied to a version the way `DECLARATION_VERSION` ties
 * the declaration copy to its wording. Bump when re-confirming against a new form.
 */
export const SA103S_FORM_VERSION = "2025-26";

/** A single SA103S box we help the subbie fill in. */
export interface Sa103sBox {
  /** SA103S box number, e.g. "20". PROVISIONAL until Aaron confirms — see TODO. */
  box: string;
  /** Human label as printed on the SA103S form. */
  label: string;
  /** Which RefundBreakdown field supplies the value (or a note when it's not a direct field). */
  source:
    | "totalPaidBeforeDeductions"
    | "expenses"
    | "materials"
    | "profit"
    | "cisDeducted"
    | "manual"; // subbie must fill from their own records — we don't hold it
  /** Short plain-English help shown under the box. */
  hint: string;
}

/**
 * Ordered mapping of the SA103S boxes we can help with from the engine breakdown.
 * The LABELS and SOURCE fields are the engineering contribution; the box NUMBERS
 * are Aaron's to confirm — every `box` is deliberately `"TODO(aaron)"` and must not
 * be shown to users as final while `HMRC_BOXES_SIGNED_OFF` is `false`.
 *
 * We do NOT guess real box numbers here. Order follows the natural reading order of
 * the short form (turnover → costs → expenses → net profit → tax deducted).
 */
export const SA103S_BOX_MAP: readonly Sa103sBox[] = [
  {
    box: "TODO(aaron)",
    label: "Your turnover — the total takings, fees, sales or money earned by your business",
    source: "totalPaidBeforeDeductions",
    hint: "The total you were paid before any CIS tax was taken off.",
  },
  {
    box: "TODO(aaron)",
    label: "Cost of goods bought for resale or goods used",
    source: "materials",
    hint: "The materials included in that total. CIS isn't charged on materials.",
  },
  {
    box: "TODO(aaron)",
    label: "Other allowable business expenses",
    source: "expenses",
    hint: "Your work expenses (tools, travel, gear) — estimated from a trade average unless you entered your own.",
  },
  {
    box: "TODO(aaron)",
    label: "Net profit",
    source: "profit",
    hint: "What's left after taking your costs and expenses off your turnover.",
  },
  {
    box: "TODO(aaron)",
    label: "Deductions on payments from contractors — CIS subcontractors only",
    source: "cisDeducted",
    hint: "The CIS tax already taken off your payments — this is what your refund is worked out against.",
  },
] as const;
