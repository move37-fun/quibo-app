/**
 * ============================================================================
 *  SA110 "TAX CALCULATION SUMMARY" — BOX SELECTION + ARITHMETIC (SIGN-OFF GATE)
 * ============================================================================
 *
 *  WHY THIS FORM EXISTS IN THE FLOW AT ALL. HMRC does the calculation itself for
 *  any paper return received by 31 October, so SA110 is OPTIONAL — the form's own
 *  TR6 guidance says "If you want to calculate your tax, ask us for the 'Tax
 *  calculation summary' pages". Aaron put it as a question on 5 Aug 2026: "HMRC do
 *  the calculation for paper returns received by 31 October, so it isn't needed,
 *  but I think we should include?" Gabriel decided on 6 Aug 2026 to include it.
 *
 *  THE RISK THAT DECISION CARRIES, recorded because it is the reason for the gate
 *  below: a figure WE compute can disagree with HMRC's own calculation, which
 *  turns a return that needed no attention into a queried one. Our arithmetic
 *  currently agrees with Aaron's to the penny (he re-ran it himself), so the risk
 *  is not that the numbers are wrong today — it is that this page asserts a
 *  liability rather than leaving HMRC to compute it.
 *
 *  ----------------------------------------------------------------------------
 *  WHICH BOXES WE FILL IS A TAX JUDGEMENT, NOT A CODING CHOICE, so it sits behind
 *  SA110_BOXES_SIGNED_OFF (default FALSE). While false the SA110 pages are not
 *  appended at all and the output stays the 11 pages it was — the form is built,
 *  tested and dark, exactly like BILLING_ENABLED and BANK_FEED_ENABLED.
 *
 *  TO GO LIVE: get Aaron to confirm the box selection below, then flip the flag.
 *  ----------------------------------------------------------------------------
 */

import { PERSONAL_ALLOWANCE, type TaxRegion } from "@/config/tax-rates";
import { class4NicOn, incomeTaxOn } from "@/lib/engine/calculator";

/**
 * Gate for the SA110 pages. DEFAULT CLOSED: the box selection is regulated content
 * Aaron has not yet confirmed, and an unsigned figure on a posted return is exactly
 * what the sign-off pattern in config/trade-rates.ts exists to prevent.
 *
 * While `false`, `fillPreparedReturnPdf` does not append TC 1–2 and the combined
 * PDF stays at 11 pages.
 */
export const SA110_BOXES_SIGNED_OFF = false;

/**
 * The SA110 boxes this simplified CIS-only route populates, and ONLY these.
 *
 * Derived from the form and HMRC's own "Tax calculation summary notes" (SA110-Notes
 * -2026), not invented. The form's instruction above box 1 is the governing rule:
 * "work out the total tax, Student Loan repayment, Postgraduate Loan repayment,
 * Class 2 NICs and Class 4 NICs due or overpaid for 2025-26. If the result is a
 * positive amount, enter it in box 1, if it's negative, enter it in box 2."
 *
 * So box 1 and box 2 are the SAME figure with opposite signs, and EXACTLY ONE is
 * ever filled — which is why `Sa110Figures` carries them as a discriminated pair
 * rather than two independent numbers that could both be set.
 *
 * EVERY OTHER BOX IS LEFT EMPTY, deliberately, and each for a stated reason:
 *  - 3 / 3.1 Student and Postgraduate Loan repayments — not collected anywhere in
 *    this flow, so we have no basis for a figure.
 *  - 4.1 Class 2 NICs — voluntary for a subbie at these profits; not ours to assume.
 *  - 5 Capital Gains Tax, 6 pension charges — out of scope for this route, and TR2
 *    answers "No" to the corresponding supplementary pages.
 *  - 7 / 8 / 9 underpaid tax and outstanding debt in a PAYE tax code — these come
 *    off the subbie's P2 coding notice, which we never see. Guessing zero would be
 *    a positive assertion that they have none.
 *  - 10 / 11 payments on account — a claim to reduce them is a decision only the
 *    subbie can make.
 *  - 12 / 13 blind person's and married couple's surplus allowance — transferred
 *    from a spouse; not collected.
 *  - 14 / 15 / 16 adjustments to an earlier year — averaging and loss carry-back,
 *    neither of which this route supports.
 *  - 17 "any other information" — free text, and nothing here is ours to write.
 */
export const SA110_BOX_MAP = {
  totalTaxDue: {
    box: "1",
    label: "Total tax due before any payments on account",
  },
  totalTaxOverpaid: { box: "2", label: "Total tax overpaid" },
  class4Nic: { box: "4", label: "Class 4 NICs due" },
} as const;

/** Real figures the SA110 summary is computed from. Whole pounds, as the SA103S boxes are. */
export interface Sa110Input {
  /**
   * SA103S box 31 — total taxable profits for the year, AFTER any capital
   * allowance in box 25 has been subtracted.
   *
   * NOT box 21. The three used to be interchangeable (box21 === box28 ===
   * box31, because nothing else populated the form's box-28/31 formulas), but
   * a car claimed on actual costs breaks that identity: box28 = box21 − box25,
   * and box31 = box28 on this simplified route. Passing box21 here would tax
   * the profit the allowance was meant to relieve. `null` (the "not positive"
   * case) must be floored to `0` by the caller — this function does not do it.
   */
  netProfit: number;
  /** SA103S box 38 — CIS deducted at source. */
  cisDeducted: number;
  /**
   * Which income tax regime applies. REQUIRED, with no default, deliberately:
   * this feeds a real posted return, and a defaulted region would quietly print
   * rest-of-UK tax for a Scottish taxpayer on a form they sign. An omission is a
   * compile error instead — the same reasoning as FilingTradingPeriod's 5Q/6Q.
   */
  region: TaxRegion;
}

/**
 * The SA110 figures, IN POUNDS AND PENCE.
 *
 * Unlike the SA103S money boxes, which are whole-pound combs, SA110's boxes carry
 * editable pence cells — so these are NOT rounded. `incomeTaxOn` and `class4NicOn`
 * return unrounded values; the engine's own `roundPounds` is applied only when it
 * assembles its estimate output, and routing through that would lose exactly the
 * pence that make these figures match Aaron's.
 */
export interface Sa110Figures {
  /** Income tax on profit above the personal allowance. Not a box — a component of box 1/2. */
  incomeTax: number;
  /** Box 4 — Class 4 NICs due. */
  class4Nic: number;
  /** Income tax + Class 4 NIC, before CIS already deducted. Not a box. */
  totalTaxDue: number;
  /** Box 2 — the amount overpaid, when CIS deducted exceeds the tax due. `0` otherwise. */
  overpaid: number;
  /** Box 1 — the amount still owed, when the tax due exceeds CIS deducted. `0` otherwise. */
  stillOwed: number;
}

/** Round to whole pence, so binary floating point can't leak a 0.005 into a printed figure. */
const toPence = (value: number): number => Math.round(value * 100) / 100;

/**
 * Compute the SA110 summary for a CIS-only case.
 *
 * PURE and deterministic — no clock, no env, no network — matching the constraints on
 * lib/filing/. Reads the SIGNED-OFF band tables through the engine's own helpers rather
 * than re-implementing the arithmetic, so there is one definition of income tax and
 * Class 4 NIC in the codebase.
 *
 * Boxes 1 and 2 are mutually exclusive: at most one of `stillOwed` / `overpaid` is
 * non-zero, and both are `0` in the exact-match case. The filler skips a zero rather
 * than printing "0.00", because a printed zero is a positive assertion.
 */
export function computeSa110Figures(input: Sa110Input): Sa110Figures {
  const incomeTax = toPence(
    incomeTaxOn(
      Math.max(0, input.netProfit - PERSONAL_ALLOWANCE),
      input.region,
    ),
  );
  const class4Nic = toPence(class4NicOn(input.netProfit));
  const totalTaxDue = toPence(incomeTax + class4Nic);
  const net = toPence(totalTaxDue - input.cisDeducted);

  return {
    incomeTax,
    class4Nic,
    totalTaxDue,
    overpaid: net < 0 ? toPence(-net) : 0,
    stillOwed: net > 0 ? net : 0,
  };
}
