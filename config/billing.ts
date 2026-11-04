/**
 * New Quibo purchases have a single £99 price. The amount authorised on an
 * existing payment remains stored on that payment; billing never reprices it.
 * Historical cohort and band decisions are recorded in
 * docs/billing-pricing-decisions.md.
 */
export const BILLING_ENABLED = true;

/** The fee for every new mandate, in pence. Historical payment amounts are preserved. */
export const QUIBO_FEE_AMOUNT = 9900;

/** Keeps previously assigned launch leads eligible; it does not change the £99 price. */
export const INTRODUCTORY_PRICING_ACTIVE = true;

/** Charge currency. GBP only. */
export const QUIBO_FEE_CURRENCY = "gbp" as const;

/**
 * Per-payment statement descriptor SUFFIX — what a subbie sees on their card
 * statement alongside the account-wide prefix.
 *
 * WHY A SUFFIX AND NOT THE REAL THING: the live Stripe account (Allen Living
 * Limited, acct_1T6DGU…) is SHARED with other products, and its account-wide
 * descriptor is "MOVE37". That setting is not ours to change — editing it would
 * change what those products' customers see too. `card_payments.
 * statement_descriptor_prefix` is unset on the account, so Stripe derives the
 * card prefix from "MOVE37" and the line reads MOVE37 then QUIBO, not QUIBO
 * alone. Verified against the live account on 2026-08-11.
 *
 * So this makes the charge *recognisable*, it does not make it clean. The thing
 * that actually prevents "who is MOVE37?" becoming a chargeback is telling the
 * customer at card capture — see components/billing/CardMandateForm.tsx. Do not
 * remove one and keep the other.
 *
 * Stripe constraints: prefix + suffix must be ≤ 22 characters, and the suffix
 * may not contain `<` `>` `\` `'` `"` or `*`.
 */
export const QUIBO_STATEMENT_DESCRIPTOR_SUFFIX = "QUIBO" as const;

/**
 * The account-wide descriptor Stripe puts in FRONT of our suffix. NOT ours to
 * set — it belongs to the shared account and currently reads "MOVE37".
 *
 * Held here rather than inline in the card form so that when billing moves to a
 * dedicated Stripe account (see docs/stripe-go-live.md §7) the customer-facing
 * copy and this explanation change in one place instead of drifting apart.
 */
export const QUIBO_STATEMENT_DESCRIPTOR_PREFIX = "MOVE37" as const;

/** Current cohort assigned to new paid leads. The stored value must stay stable. */
export const PAID_COHORT = "test-2" as const;

/** Historic launch cohort. Existing leads retain this identifier and now pay £99. */
export const LAUNCH_COHORT = "first-20" as const;

/** Historic July Meta leads whose offer cannot be reconstructed remain unchargeable. */
export const LEGACY_FREE_COHORT = "first-20-free" as const;

/** Staff rehearsal leads remain unchargeable. */
export const INTERNAL_COHORT = "internal" as const;

/** Recognized cohorts eligible for a £99 mandate. */
export type ChargeableCohort = typeof LAUNCH_COHORT | typeof PAID_COHORT;

/** The launch offer is closed to new leads. Cohort assignment remains write-once. */
export const LAUNCH_COHORT_ALLOWANCE = 0;

/** Assign new leads to the paid cohort; retained for the existing assignment contract. */
export const PAID_COHORT_ASSIGNMENT_ENABLED = true;

/** Keep cohort assignment stable for stored leads; new leads enter the paid cohort. */
export function cohortForServedCount(
  clientsServed: number,
  paidCohortOpen: boolean,
): ChargeableCohort {
  if (!paidCohortOpen) return LAUNCH_COHORT;
  return clientsServed < LAUNCH_COHORT_ALLOWANCE ? LAUNCH_COHORT : PAID_COHORT;
}

/** Only named cohorts may create a £99 mandate; free and unknown cohorts are refused. */
export function isBillingEligible(
  cohort: string | undefined | null,
): cohort is ChargeableCohort {
  if (!BILLING_ENABLED) return false;
  if (cohort === PAID_COHORT) return true;
  return INTRODUCTORY_PRICING_ACTIVE && cohort === LAUNCH_COHORT;
}

/** Only named free cohorts may receive a return without a successful charge. */
export function isFreeFilingCohort(cohort: string | null): boolean {
  if (cohort === LEGACY_FREE_COHORT || cohort === INTERNAL_COHORT) return true;
  if (cohort === LAUNCH_COHORT && !INTRODUCTORY_PRICING_ACTIVE) return true;
  return (
    !BILLING_ENABLED && (cohort === LAUNCH_COHORT || cohort === PAID_COHORT)
  );
}

/**
 * REFUND GUARANTEE / MONEY-BACK — NOT BUILT.
 *
 * The customer-facing "money-back if we don't get you a refund" promise is a
 * later build, pending Aaron's (accountant) wording sign-off. Intentionally no
 * logic here — do not add refund-guarantee behaviour until the wording is signed
 * off. See docs/CLAUDE.md follow-ups.
 */
