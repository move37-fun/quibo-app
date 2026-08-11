/**
 * ============================================================================
 *  BILLING — FLAT ONE-OFF FEE (TEST 2) — SIGN-OFF / GO-LIVE GATE
 * ============================================================================
 *
 *  Single source of truth for the paid-cohort ("test 2") billing config. Mirrors
 *  the sign-off-gate pattern used by config/trade-rates.ts (RATES_SIGNED_OFF): a
 *  code-only flag flipped in ONE line to go live, never stored or read from
 *  Supabase.
 *
 *  The charge model is a FLAT ONE-OFF FEE taken when the subbie files, via a
 *  saved-card mandate (SetupIntent up front → off-session PaymentIntent at
 *  filing). NOT a % of the refund, NOT a subscription, NOT the £299 older-years
 *  charge — those are later, separate builds.
 *
 *  ----------------------------------------------------------------------------
 *  TWO HARD SAFETY RULES:
 *   1. The FREE First-20 cohort must NEVER be charged. Every charge path is
 *      double-gated by `BILLING_ENABLED` AND the paid-cohort check
 *      (`isBillingEligible`), and the charge is not mounted in the live flow.
 *   2. Going live is a DELIBERATE one-line flip of `BILLING_ENABLED` to `true`
 *      (with real Stripe keys wired). While it is `false`, no charge or mandate
 *      can be created.
 *  ----------------------------------------------------------------------------
 */

/**
 * Global go-live gate. While `false`, no mandate is created and no card is
 * charged — the one-line flip to `true` (with Stripe keys configured) is the
 * deliberate go-live change. Mirrors RATES_SIGNED_OFF in config/trade-rates.ts.
 */
export const BILLING_ENABLED = false;

/**
 * The flat fee, in PENCE (Stripe's smallest-currency-unit convention). Tunable.
 *
 * ⚠️ PLACEHOLDER — pricing is still being tested and this figure is NOT final.
 * 9900 = £99.00, matching the "flat fee from £99" copy currently shown on the
 * calculator capture step. Confirm the real number before go-live.
 */
export const QUIBO_FEE_AMOUNT = 9900;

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

/**
 * The ONLY cohort that is ever charged. First-20 (and anything else) is free and
 * must never reach a charge. The caller tags its flow with a cohort string and
 * `isBillingEligible` refuses everything but this value.
 */
export const PAID_COHORT = "test-2" as const;

/**
 * Authoritative eligibility gate for creating a mandate or taking a charge.
 * Default-closed: returns `true` ONLY when billing is enabled AND the cohort is
 * the paid cohort. Any other cohort (notably the free First-20) → `false`.
 */
export function isBillingEligible(cohort: string | undefined | null): boolean {
  return BILLING_ENABLED && cohort === PAID_COHORT;
}

/**
 * REFUND GUARANTEE / MONEY-BACK — NOT BUILT.
 *
 * The customer-facing "money-back if we don't get you a refund" promise is a
 * later build, pending Aaron's (accountant) wording sign-off. Intentionally no
 * logic here — do not add refund-guarantee behaviour until the wording is signed
 * off. See docs/CLAUDE.md follow-ups.
 */
