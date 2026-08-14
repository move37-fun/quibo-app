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
 * ⚠️ THE RULE IS SETTLED; THE BOX IS NOT. Aaron's wording ("count as trading
 * income") is box 9's territory, but SA103S separates turnover (box 9) from
 * other business income (box 15/16), and both feed the same profit figure while
 * misstating its composition. Putting it in the wrong box is a wrong return that
 * still reconciles, and there is no conservative direction to guess in — so the
 * gate below is CLOSED and the proceeds reach no box at all until he answers.
 *
 * While it is closed the declared amount is still captured and REPORTED as
 * withheld, so the gap is loud rather than silently missing. Opening it is a
 * one-line change, exactly like RATES_SIGNED_OFF in config/trade-rates.ts.
 */
import type { Pence } from "@/lib/statement-parse/money";

/**
 * Whether Aaron has confirmed WHICH box disposal proceeds belong in.
 *
 * `false` until he answers. Flip this, and record his words and the date in
 * this file's header, in the same commit.
 */
export const DISPOSAL_BOX_SIGNED_OFF = false;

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
 */
export function disposalProceedsToInclude(proceedsPence: Pence): Pence | null {
  return DISPOSAL_BOX_SIGNED_OFF ? proceedsPence : null;
}
