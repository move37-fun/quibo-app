/**
 * Sale proceeds of kit the subbie previously expensed — the INCOME half of the
 * cash basis.
 *
 * Aaron, 7 Aug 2026 22:52: "if a subbie sells a piece of kit they previously
 * expensed, the sale proceeds count as trading income on the return."
 *
 * WHY THIS EXISTS AT ALL. Under the cash basis the full cost of a tool was
 * deducted when it was paid for, so selling it later brings the proceeds back
 * into trading income — otherwise the subbie keeps both the deduction and the
 * untaxed sale. Nothing else in the pipeline can catch it: `groupMoneyOut`
 * classifies money OUT only, so a sale never reaches the categoriser, and
 * turnover comes from CIS statements and the customer's own declaration. A
 * disposal is invisible to every automated path — it can only be ASKED.
 *
 * ⚠️ ANSWERED 2026-08-18 — BOX 10, NOT TURNOVER. Aaron: "Put the proceeds into
 * other business income rather than turnover. Keep it separate from the normal CIS
 * turnover figure… capture the amount received and include it as other business
 * income. Don't add it to the CIS sales/turnover figure."
 *
 * ⚠️ THE BOX NUMBER IS OUR READING, NOT HIS RULING, and the difference is recorded
 * because it can only be corrected if it is visible. SA103S carries TWO boxes
 * labelled as other business income:
 *
 *   box 10 — "Any other business income not included in box 9", in the Business
 *            income section, feeding net profit at box 21.
 *   box 30 — "Any other business income not included in box 9 or box 10", in the
 *            Calculating your taxable profits section, added after box 28.
 *
 * His sentence fits box 10 on the natural reading — it sits beside turnover, and
 * "not included in box 9" is precisely "keep it separate from the normal CIS
 * turnover figure" — but it does not EXCLUDE box 30. The two reach taxable profit
 * by different routes, so the tax due is identical while the composition is wrong,
 * and a return in the wrong one reconciles against every other figure on the page.
 * That is the same class of error the box-25 exercise was built to rule out. The
 * question is with him; box 10 ships meanwhile because leaving real income off the
 * return is worse than putting it in the more likely of two boxes.
 *
 * Note the earlier version of this comment said "box 15/16", as did the email that
 * asked him. Both were wrong: 15 and 16 are EXPENSE boxes on the short form. The
 * numbers above were read off public/hmrc/SA103S-2026.pdf.
 */
import type { Pence } from "@/lib/statement-parse/money";

/**
 * Whether Aaron has confirmed WHICH box disposal proceeds belong in.
 *
 * `true` since 2026-08-19, on his answer of 2026-08-18 quoted in the header — with
 * the caveat recorded there that he named the CONCEPT ("other business income") and
 * we chose the box number.
 */
export const DISPOSAL_BOX_SIGNED_OFF = true;

/**
 * The proceeds that may actually be added to the return, or `null` when we hold
 * no signed-off box for them.
 *
 * THE ONE DOOR. Every caller goes through this rather than reading the flag, so
 * re-opening the gate can never leave one surface including the proceeds while
 * another leaves them out — the same shape as `mileageClaimPence` owning the
 * per-year mileage sign-off.
 *
 * A null return is NOT "they sold nothing": zero proceeds are a real answer and
 * come back as `0`. Null means we are declining to place a figure.
 *
 * WHAT THE CALLER MUST DO WITH THE RETURN VALUE: put it in `otherBusinessIncome`
 * (box 10), never in `turnover` (box 9). The gate no longer protects against that
 * mistake — it is open — so the invariant lives in `recompute` and its tests.
 */
export function disposalProceedsToInclude(proceedsPence: Pence): Pence | null {
  return DISPOSAL_BOX_SIGNED_OFF ? proceedsPence : null;
}
