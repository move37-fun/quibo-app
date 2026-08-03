// HARD BOUNDARY — Aaron-owned tax-correctness artifact.
// The SA103S box NUMBERS below were confirmed by Aaron against the 2025/26 SA103S form
// (see the box map). They stay behind HMRC_BOXES_SIGNED_OFF until the flag is flipped to
// true as a separate, deliberate go-live step — while it is false the assist still renders
// the "box number to be confirmed" state and never presents a number as final.
// Aaron cannot open .ts files — send him the mapping as a plain table for any re-sign-off.

import type { RefundEstimate } from "@/lib/engine/types";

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
 *  `RATES_SIGNED_OFF` pattern.
 *
 *  ----------------------------------------------------------------------------
 *  AARON'S SIGN-OFF (2025/26 SA103S, simplified <£90k route):
 *    - Box 9  — turnover (gross, includes labour + materials).
 *    - Box 20 — TOTAL allowable expenses as a SINGLE figure. Under £90k turnover
 *               the total goes straight in box 20 rather than being broken down
 *               across boxes 11–19. Every Quibo user is under £90k (the calculator
 *               hard-gates at VAT_REGISTRATION_THRESHOLD = £90,000), so this
 *               simplified route applies to ALL in-scope subbies. Boxes 11
 *               (materials) and 19 (other expenses) are NOT populated as separate
 *               filing entries — materials is folded into the box-20 total.
 *    - Box 21 — net profit, computed as box 9 − box 20 (NOT summed from individual
 *               expense lines).
 *    - Box 38 — CIS deductions.
 *
 *  OVERRIDING RULE (Aaron): the trade-average expense % must NEVER feed the filing
 *  return. Box 20 must be the subbie's REAL expenses only. The assist has no expense
 *  input of its own — it reflects the estimate — so when the estimate defaulted
 *  expenses to a trade average (`expensesWereDefaulted`) we hold NO real figure and
 *  must not fabricate one: box 20 (and the box-21 net profit that depends on it)
 *  degrade to "you enter this yourself". See `deriveSa103sValues` below.
 *  ----------------------------------------------------------------------------
 *  GOING LIVE: flip `HMRC_BOXES_SIGNED_OFF` to `true`. That is the one-line change;
 *  the confirmed box numbers are already in `SA103S_BOX_MAP`.
 *  ----------------------------------------------------------------------------
 */

/**
 * Global gate. While `false`, the box guide shows a "numbers being finalised"
 * notice and a "box number to be confirmed" state on every row — never a box
 * number. Flipping this to `true` is the one-line go-live change. Mirrors
 * `RATES_SIGNED_OFF`. Now `true`: Aaron signed off the box mapping (boxes 9/20/21/38,
 * 2025/26 SA103S), so the guide presents the confirmed box numbers as final.
 */
export const HMRC_BOXES_SIGNED_OFF = true;

/**
 * The SA103S form year this mapping is valid for. Box numbering can shift between
 * form years, so a mapping is tied to a version the way `DECLARATION_VERSION` ties
 * the declaration copy to its wording. Bump when re-confirming against a new form.
 */
export const SA103S_FORM_VERSION = "2025-26";

/**
 * Stable identity for each box we help with. Decouples the box ROW (label/hint/number,
 * below) from how its VALUE is derived (`deriveSa103sValues`), so the guide never indexes
 * a raw breakdown field for the computed boxes (20/21).
 */
export type Sa103sBoxKey =
  | "turnover" // box 9
  | "totalAllowableExpenses" // box 20 — single figure, real expenses only
  | "netProfit" // box 21 — box 9 − box 20
  | "cisDeducted"; // box 38

/** A single SA103S box we help the subbie fill in. */
export interface Sa103sBox {
  /** SA103S box number, e.g. "20". Confirmed by Aaron for SA103S 2025/26. */
  box: string;
  /** Stable key linking this row to its derived value (see `deriveSa103sValues`). */
  key: Sa103sBoxKey;
  /** Human label as printed on the SA103S form. */
  label: string;
  /** Short plain-English help shown under the box. */
  hint: string;
}

/**
 * Ordered mapping of the four SA103S boxes we help with, in the reading order of the
 * short form (turnover → total expenses → net profit → CIS deducted). Box numbers are
 * Aaron-confirmed for the 2025/26 form; while `HMRC_BOXES_SIGNED_OFF` is false the UI
 * still hides them behind the "to be confirmed" state.
 *
 * Materials (SA103S box 11) and "other expenses" (box 19) are deliberately NOT rows here:
 * on the simplified <£90k route their total goes into box 20 as one figure. Materials is
 * folded into box 20 via the engine's net-profit maths (box 20 = turnover − net profit),
 * so there is no separate materials box for the subbie to fill.
 *
 * TODO(aaron): boxes 28 and 31 may be missing from this map. Your own test return
 * ("Test pdf of tax return", 31 Jul 2026) fills SES 2 box 28 ("Net business profit for tax
 * purposes") and box 31 ("Total taxable profits from this business") with the SAME figure as
 * box 21 — £31,776 in all three — because there were no capital allowances or adjustments. The
 * signed-off map here stops at 9/20/21/38, so a return we generate leaves 28 and 31 blank
 * where yours has figures. Deliberately NOT added: whether a blank box 28/31 is acceptable, and
 * whether they always equal box 21 for our <£90k CIS cases, is a tax judgement, not a code fix.
 * Same question for SES 1 boxes 5Q/6Q (which the form marks "you must put 'X' in one box") and
 * box 7 (date your books are made up to) — all filled on yours, all blank on ours.
 */
export const SA103S_BOX_MAP: readonly Sa103sBox[] = [
  {
    box: "9",
    key: "turnover",
    label:
      "Your turnover — the total takings, fees, sales or money earned by your business",
    hint: "The total you were paid before CIS tax was deducted, including materials.",
  },
  {
    box: "20",
    key: "totalAllowableExpenses",
    label: "Total allowable expenses",
    hint: "Your own real work expenses for the year — tools, travel, gear, materials and other job costs. Use your actual figures, not an estimate.",
  },
  {
    box: "21",
    key: "netProfit",
    label: "Net profit",
    hint: "What's left after taking your costs and expenses off your turnover.",
  },
  {
    box: "38",
    key: "cisDeducted",
    label: "Deductions on payments from contractors — CIS subcontractors only",
    hint: "The CIS tax already taken off your payments",
  },
] as const;

/** Reason a box value isn't ours to supply — the subbie must enter it themselves. */
export type Sa103sUnavailableReason = "needsRealExpenses";

/** The whole-pound value for a box, or `null` when the subbie must enter it themselves. */
export interface Sa103sBoxValue {
  /** Whole-pound figure to show/copy, or `null` when we can't supply it. */
  value: number | null;
  /** Present iff `value` is null — why we can't supply it. */
  unavailableReason?: Sa103sUnavailableReason;
}

/** Raw filing figures (whole or fractional £) that map onto the SA103S boxes. */
export interface Sa103sFigures {
  /** Turnover (→ box 9) — gross, includes labour + materials (£). */
  turnover: number;
  /** Total allowable expenses (→ box 20) — single figure, the subbie's REAL expenses (£). */
  totalAllowableExpenses: number;
  /** CIS tax deducted (→ box 38) (£). */
  cisDeducted: number;
}

/** The four SA103S box figures, each a whole-pound integer ready for the form. */
export interface Sa103sBoxFigures {
  /** Box 9 — turnover. */
  box9: number;
  /** Box 20 — total allowable expenses. */
  box20: number;
  /** Box 21 — net profit (box 9 − box 20). */
  box21: number;
  /** Box 38 — CIS deducted. */
  box38: number;
}

/**
 * THE single definition of the SA103S box arithmetic, over RAW figures (no RefundEstimate).
 * Both the estimate-based guide (`deriveSa103sValues`) and the paper-return generator
 * (`lib/filing/sa103s-return.ts`) call this, so the box→field mapping and the net-profit
 * formula live in ONE place and can never drift. Figures are rounded to whole pounds
 * (HMRC's boxes take a bare whole-pound number).
 *
 *   box 9  = turnover
 *   box 20 = total allowable expenses (real expenses only — NEVER a trade average)
 *   box 21 = box 9 − box 20   ← the net-profit formula, defined once, here
 *   box 38 = CIS deducted
 *
 * Callers own the "is this a real figure?" decision: `deriveSa103sValues` withholds
 * box 20/21 when the estimate defaulted expenses; the generator only ever receives real,
 * user-supplied figures. This helper just does the arithmetic on what it's given.
 */
export function computeSa103sBoxes(figures: Sa103sFigures): Sa103sBoxFigures {
  const box9 = Math.round(figures.turnover);
  const box20 = Math.round(figures.totalAllowableExpenses);
  const box38 = Math.round(figures.cisDeducted);
  // Net profit computed EXACTLY as box 9 − box 20 (Aaron) — not summed from expense lines,
  // not read from any pre-computed profit. Both integers already, so this reconciles.
  const box21 = box9 - box20;
  return { box9, box20, box21, box38 };
}

/**
 * Derive the whole-pound figure for each SA103S box from a finished estimate — the bridge
 * from the estimate to the shared box arithmetic (`computeSa103sBoxes`), kept pure and
 * framework-free so it's unit-tested.
 *
 * - Box 9 (turnover) and box 38 (CIS) are read straight from the breakdown — always real.
 * - Box 20 (total allowable expenses) = turnover − net profit, i.e. every allowable cost
 *   the engine deducted (labour-side expenses + materials) folded into ONE figure per
 *   Aaron's simplified route. CRITICAL: when the estimate defaulted expenses to a trade
 *   average (`expensesWereDefaulted`), we hold no real figure — the trade average must
 *   never feed the filing return — so box 20 (and box 21, which depends on it) return
 *   `null` with `needsRealExpenses`, and the guide asks the subbie to enter their own.
 * - Box 21 (net profit) is box 9 − box 20 (via `computeSa103sBoxes`), so the three figures
 *   reconcile on screen the way HMRC expects.
 */
export function deriveSa103sValues(
  estimate: RefundEstimate,
): Record<Sa103sBoxKey, Sa103sBoxValue> {
  const b = estimate.breakdown;
  // Box 20 folds materials + labour-side expenses into one figure: turnover − net profit.
  const boxes = computeSa103sBoxes({
    turnover: b.totalPaidBeforeDeductions,
    totalAllowableExpenses: b.totalPaidBeforeDeductions - b.profit,
    cisDeducted: b.cisDeducted,
  });

  // The trade-average default must never become a filing figure (Aaron). Without a real
  // expenses figure we cannot supply box 20 — and therefore not box 21 either.
  if (estimate.expensesWereDefaulted) {
    return {
      turnover: { value: boxes.box9 },
      totalAllowableExpenses: {
        value: null,
        unavailableReason: "needsRealExpenses",
      },
      netProfit: { value: null, unavailableReason: "needsRealExpenses" },
      cisDeducted: { value: boxes.box38 },
    };
  }

  return {
    turnover: { value: boxes.box9 },
    totalAllowableExpenses: { value: boxes.box20 },
    netProfit: { value: boxes.box21 },
    cisDeducted: { value: boxes.box38 },
  };
}
