import { isBillingEligible } from "@/config/billing";
import type { WaitlistOffer } from "@/lib/waitlist/store";
import { billingEligibleForLead } from "./waitlist-price";

/**
 * The filing fee to SHOW a customer against the authorise action, in pence.
 *
 * Pure, and deliberately a sibling of `isBillingEligible` / `feeToChargePence`
 * rather than a ternary inline in a page: this is a money decision, and this repo
 * keeps money decisions in pure functions with tests on them.
 *
 * ⚠️ THE FIGURE COMES FROM THE STORED MANDATE, NEVER FROM CONFIG. `feeToChargePence`
 * and `bandedFeePence` resolve a price at MANDATE-CREATION time, that resolved amount
 * is persisted on the payment row, and `chargeFilingFee` bills the stored value. So
 * re-deriving a price at display time — against a claim that may have moved since the
 * card was saved — would quote the customer a figure they never authorised and then
 * charge them a different one. `app/api/dashboard/authorize` reads its own `feePence`
 * off the payment row for exactly this reason. Hence the stored amount arrives as an
 * argument and this function has no access to the claim at all: it CANNOT re-derive a
 * price, by construction.
 *
 * ⚠️ ELIGIBILITY GATES THE DISPLAY, not merely the existence of a mandate. A saved
 * mandate can outlive a cohort that is no longer chargeable — `BILLING_ENABLED` going
 * off, `INTRODUCTORY_PRICING_ACTIVE` ending for the launch cohort, or a lead moved to
 * an unpriced cohort — and in each case `chargeFilingFee` re-checks the stored cohort
 * and refuses. Showing a price we are not going to take would name money the customer
 * never pays, on the screen whose one job is that they can trust what it says.
 *
 * Returns null rather than 0 when there is nothing to show: zero is a price, and
 * "free" is a claim we do not make here. Null renders the plain authorise button.
 */
export function feeToShowPence(
  cohort: string | undefined | null,
  /**
   * `amountPence` off the latest mandate for this lead, or null/undefined when there
   * is no mandate. Not the claim, and not a band — see the warning above.
   */
  mandateAmountPence: number | null | undefined,
  offer: WaitlistOffer = { kind: "none" },
  launchPricePence: number | null = null,
): number | null {
  if (offer.kind === "error") return null;
  if (offer.kind === "member") {
    if (!billingEligibleForLead(cohort, offer)) return null;
    if (
      launchPricePence === null ||
      !Number.isSafeInteger(launchPricePence) ||
      launchPricePence <= 0
    )
      return null;
    return mandateAmountPence === Math.ceil(launchPricePence / 2)
      ? mandateAmountPence
      : null;
  }
  if (!isBillingEligible(cohort)) return null;
  return typeof mandateAmountPence === "number" ? mandateAmountPence : null;
}
