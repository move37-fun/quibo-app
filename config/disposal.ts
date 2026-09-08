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
 * untaxed sale. Nothing else in the pipeline can catch it, for EITHER family:
 * `candidateLinesFromBank` classifies money OUT only (a sale is money in, so
 * it is skipped before a line is even built), and `candidateLinesFromCard`
 * skips a payment/credit the same way — so a sale never reaches the
 * categoriser, and turnover comes from CIS statements and the customer's own
 * declaration. A disposal is invisible to every automated path — it can only
 * be ASKED.
 *
 * ⚠️ ANSWERED 2026-08-18 — BOX 10, NOT TURNOVER. Aaron: "Put the proceeds into
 * other business income rather than turnover. Keep it separate from the normal CIS
 * turnover figure… capture the amount received and include it as other business
 * income. Don't add it to the CIS sales/turnover figure."
 *
 * ✅ BOX 10 CONFIRMED BY AARON, 2026-08-21: "Box 10 is correct if on a cash basis."
 * Everyone here is on the cash basis (his ruling of 7 Aug 2026), so the condition is
 * always met. Box 30 is ruled out and the earlier caveat is closed.
 *
 * For the record, since it is the reason the question was worth asking: SA103S carries
 * TWO boxes labelled as other business income — box 10 ("Any other business income not
 * included in box 9", in the Business income section, feeding net profit at box 21) and
 * box 30 ("...not included in box 9 or box 10", added after box 28). They reach taxable
 * profit by different routes, so the tax due is identical while the composition is
 * wrong, and a return in the wrong one reconciles against every other figure on the
 * page.
 *
 * ⚠️ HIS CONFIRMATION CAME WITH AN EXCEPTION, AND IT IS THE HALF THAT NEEDED BUILDING:
 * "The only important exception is cars, and cars will be dealt with on the capital
 * allowances, so we need to know if the disposal proceeds relate to cars or anything
 * that capital allowances should be claimed on." A car's cost never reached box 20 — it
 * is relieved through box 24.1 or box 25 — so putting its sale proceeds in box 10 would
 * tax the disposal while the allowance side went unadjusted. Hence `DisposalAssetKind`:
 * proceeds only reach box 10 once the customer has told us they are NOT a car or other
 * capital-allowance asset.
 *
 * Note the earlier version of this comment said "box 15/16", as did the email that
 * asked him. Both were wrong: 15 and 16 are EXPENSE boxes on the short form. The
 * numbers above were read off public/hmrc/SA103S-2026.pdf.
 */
import type { Pence } from "@/lib/statement-parse/money";

/**
 * Whether Aaron has confirmed WHICH box disposal proceeds belong in.
 *
 * `true` since 2026-08-19 on his answer of 2026-08-18, and no longer carrying a
 * caveat: he confirmed the box NUMBER itself on 2026-08-21 ("Box 10 is correct if on
 * a cash basis"). Kept as a gate rather than deleted because it is still the one-line
 * rollback if the placement is ever reopened.
 */
export const DISPOSAL_BOX_SIGNED_OFF = true;

/**
 * What the customer sold — the distinction Aaron's exception turns on.
 *
 * A VAN IS `expensed_kit`, NOT a capital-allowance asset, and that is the trap worth
 * naming: under the cash basis a van's purchase is an ordinary expense in box 20, so
 * its sale proceeds DO belong in box 10 like any tool. Only a car is relieved through
 * the allowance boxes. Someone reading "vehicle" as the exception would wrongly
 * withhold every van sale.
 */
export type DisposalAssetKind =
  /** Tools, plant, equipment, a van — anything whose cost was claimed as an expense. */
  | "expensed_kit"
  /** A car, or anything a capital allowance is being claimed on. Withheld. */
  | "capital_allowance_asset";

/** Why proceeds the customer told us about are not in their figures. */
export type DisposalWithheldReason =
  /** We hold no signed-off box for them. Only reachable if the gate is closed again. */
  | "box_not_signed_off"
  /**
   * A car or other capital-allowance asset. Aaron's exception of 2026-08-21: these
   * are "dealt with on the capital allowances", so box 10 is the wrong box and a
   * person has to price the disposal against the allowance instead.
   */
  | "capital_allowance_asset"
  /** They told us an amount but not what it was. Nothing to decide from yet. */
  | "asset_kind_outstanding";

/** Where a declared disposal goes — a box, or a named reason it does not. */
export type DisposalPlacement =
  | { kind: "include"; proceedsPence: Pence }
  | { kind: "withhold"; reason: DisposalWithheldReason };

/**
 * Where a declared disposal goes: box 10, or a withholding with a reason.
 *
 * THE ONE DOOR. Every caller goes through this rather than reading the flag or the
 * asset kind itself, so no surface can include proceeds another leaves out — the same
 * shape as `mileageClaimPence` owning the per-year mileage sign-off. It returns the
 * REASON alongside the decision so the customer-facing copy cannot describe a
 * withholding that did not happen.
 *
 * A withholding is NOT "they sold nothing": zero proceeds are a real answer and come
 * back as `include` with `0`. Both `withhold` cases mean we are declining to place a
 * figure we were given.
 *
 * WHAT THE CALLER MUST DO WITH AN `include`: put it in `otherBusinessIncome` (box 10),
 * never in `turnover` (box 9). Neither gate protects against that mistake, so the
 * invariant lives in `recompute` and its tests.
 */
export function disposalPlacement(
  proceedsPence: Pence,
  assetKind: DisposalAssetKind | null,
): DisposalPlacement {
  if (!DISPOSAL_BOX_SIGNED_OFF)
    return { kind: "withhold", reason: "box_not_signed_off" };
  // ZERO SHORT-CIRCUITS BEFORE THE ASSET QUESTION. "I sold nothing" is a complete
  // answer, and asking what the nothing was would be friction on a figure that
  // cannot move — see `questions.ts`, which does not ask in that case either.
  if (proceedsPence === 0) return { kind: "include", proceedsPence: 0 };
  if (assetKind === null)
    return { kind: "withhold", reason: "asset_kind_outstanding" };
  // Aaron's exception. A car is relieved through box 24.1/25, so its proceeds must be
  // priced against the allowance by a person rather than taxed in box 10.
  if (assetKind === "capital_allowance_asset")
    return { kind: "withhold", reason: "capital_allowance_asset" };
  return { kind: "include", proceedsPence };
}
