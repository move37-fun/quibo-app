/**
 * ============================================================================
 *  BILLING — ONE-OFF FILING FEE — SIGN-OFF / GO-LIVE GATE
 * ============================================================================
 *
 *  Single source of truth for billing config. Mirrors the sign-off-gate pattern
 *  used by config/trade-rates.ts (RATES_SIGNED_OFF): a code-only flag flipped in
 *  ONE line, never stored or read from Supabase.
 *
 *  The charge model is a ONE-OFF FEE taken when we hand the return over, via a
 *  saved-card mandate (SetupIntent up front → off-session PaymentIntent at
 *  handover). NOT a % of the refund, NOT a subscription, NOT the £299 older-years
 *  charge — those are later, separate builds.
 *
 *  ----------------------------------------------------------------------------
 *  THERE ARE NOW TWO PRICES, ONE PER COHORT — this is the thing to understand
 *  before touching anything below:
 *
 *    • LAUNCH_COHORT ("first-20") pays INTRODUCTORY_FEE_AMOUNT — £10, flat,
 *      whatever the claim, in exchange for a video review.
 *    • PAID_COHORT ("test-2") pays the PUBLISHED BANDS — £49 under a £999 claim,
 *      £99 at or over it (bandedFeePence).
 *
 *  ⚠️ THOSE TWO WERE INVERTED IN CODE UNTIL 19 AUG 2026, and the inversion is
 *  worth knowing because both halves read as deliberate. `feeToChargePence`
 *  returned the £10 introductory price for EVERY cohort and discarded the band it
 *  had just computed, while `isBillingEligible` admitted the paid cohort ALONE. So
 *  the group Rich agreed should pay £10 could not be charged at all, and the group
 *  whose £49/£99 is published on the homepage and in Terms would have been charged
 *  £10. Nobody was ever charged either figure (`payments` was 0 rows), so there is
 *  nothing to unwind — but do not "restore" either half.
 *
 *  HARD SAFETY RULES — and rule 1 is NOT what it used to be:
 *   1. NOBODY IS CHARGED A PRICE THEIR COHORT DID NOT EARN, and no unrecognised
 *      cohort is charged at all. `isBillingEligible` enumerates the two chargeable
 *      cohorts and refuses everything else — notably NULL, which is what
 *      `resolveCohortForLead` returns when the served count cannot be read and what
 *      3 of the 31 live leads carry. This REPLACES the older rule "the FREE
 *      First-20 cohort must NEVER be charged", which is no longer true: Rich
 *      priced them at £10 on 12 Aug 2026 and the gate now admits them. Treat
 *      `isBillingEligible`, `feeToChargePence` and `resolveCohortForLead` as
 *      load-bearing money code, not configuration — they are the only things
 *      between a real card and a real charge, and the charge IS mounted in the
 *      live flow (app/api/dashboard/authorise).
 *   2. Going live was a DELIBERATE one-line flip of `BILLING_ENABLED` to `true`.
 *      **DONE, 13 Aug 2026** — spent, and no longer a safety net.
 *  ----------------------------------------------------------------------------
 */

/**
 * Global go-live gate. While `false`, no mandate is created and no card is
 * charged. Mirrors RATES_SIGNED_OFF in config/trade-rates.ts.
 *
 * ⚠️ **FLIPPED TO `true` ON 13 AUG 2026 — Gabriel's explicit instruction.** The
 * live Stripe keys are wired on production (both secrets set 12 Aug, the
 * publishable key merged 13 Aug in #277), so this is no longer inert config.
 *
 * ⚠️ WHAT THIS FLAG NO LONGER BUYS YOU, changed 19 Aug 2026. Every older version
 * of this comment reassured the reader that nothing could be charged *today*
 * because `isBillingEligible` required `PAID_COHORT` and every live lead resolved
 * to the free `first-20`. **That reassurance is gone**: the launch cohort is now
 * chargeable at £10 while `INTRODUCTORY_PRICING_ACTIVE` holds, so the ~28 live
 * `first-20` leads are chargeable, and the next customer to reach the authorise
 * step saves a card. Do not reinstate the old wording from memory — and do not
 * infer a brake from the release history, which is what produced the wrong
 * version of this comment twice before.
 *
 * WHAT ACTUALLY STOPS A CHARGE NOW, in full:
 *   1. This flag. It is `true`.
 *   2. `isBillingEligible` — refuses NULL and any cohort that is not one of the
 *      two chargeable ones. The 3 NULL-cohort live leads are still refused.
 *   3. `INTRODUCTORY_PRICING_ACTIVE` — the one-line way back to a free first-20.
 *   4. A saved mandate. No card, no charge: `payments` was 0 rows on quibo-live at
 *      18 Aug 2026, so the first mandate is still ahead of us, not behind.
 *
 * The served-client counter is NO LONGER a brake on *whether* anyone is charged —
 * only on *how much*. It decides which of the two prices a new lead gets, and it
 * still opens by itself: `cohortForServedCount` hands out `PAID_COHORT` unaided
 * once 20 returns have been authorised, moving the price from £10 to the bands
 * with no flag flip and no deploy. Write-once means nobody is ever re-priced.
 *
 * Reverting this flag is still a one-line change, and nothing persisted depends
 * on it.
 */
export const BILLING_ENABLED = true;

/**
 * The STANDARD fee, in PENCE (Stripe's smallest-currency-unit convention) — the
 * upper of the two published bands, and the price quoted in marketing copy
 * ("£99 at £999 or more", app/page.tsx). 9900 = £99.00.
 *
 * NOT necessarily the amount charged: see `feeToChargePence`. The fee is banded by
 * claim size for the paid cohort, and replaced by a flat £10 for the launch cohort.
 */
export const QUIBO_FEE_AMOUNT = 9900;

/**
 * The LOWER band, in pence. 4900 = £49.00 — the honest basis for the "from £49"
 * entry price.
 */
export const QUIBO_FEE_LOWER_BAND_AMOUNT = 4900;

/**
 * Claim size at which the fee steps up to `QUIBO_FEE_AMOUNT`, in pence.
 * 99_900 = £999.00, and the higher band applies AT this figure, not above it.
 *
 * Rich set this on 12 Aug 2026: "I think we do £49 for under £999 over that £99".
 * He moved it down from £2,000 in response to the acquisition economics — at the
 * measured £8.87 cost per lead, break-even lead-to-filed conversion is about 9%
 * at £99 but about 18% at £49, against 4.3% measured. So a £49 band cannot pay
 * for its own acquisition, and at a £999 boundary almost every real CIS claim
 * (typically low thousands) sits in the £99 band while "from £49" stays true.
 *
 * ⚠️ A straight percentage of the refund was explicitly REJECTED — it reads as
 * contingent-fee work, which we must stay clear of because we are not agents.
 * Do not "simplify" these bands into a percentage.
 */
export const FEE_BAND_BOUNDARY_PENCE = 99_900;

/**
 * The LAUNCH COHORT'S PRICE, in pence, given in exchange for a video review.
 * 1000 = £10.00.
 *
 * Rich, 12 Aug 2026, answering the direct question of whether the £10 and the free
 * First-20 were the same people: "We give them the discount as long as they do us
 * video review, if not they ask why only £10 we use it as we need reviews". Read
 * with his 11 Aug line — "it dont matter at moment as we charging £10 … the £10
 * for first 20 customers" — the £10 IS the first-20 price. That is the near-term
 * charge, and the one that proves the rail.
 *
 * ⚠️ THIS IS TIED TO THE LAUNCH (first-20) COHORT, AND ONLY TO IT. An earlier
 * version of this comment said the exact opposite — "This is NOT tied to the free
 * First-20 cohort, who … must never be charged at all" — which is how the £10
 * ended up attached to the paid cohort instead. The first-20 promise moved from
 * "free for a video" to "£10 for a video"; it did not disappear.
 *
 * THE REVIEW IS NOT ENFORCED, deliberately: it happens after the charge, so there
 * is no gate and no clawback — the low price is simply the leverage for asking.
 * Changing that is a product decision, not a tidy-up.
 */
export const INTRODUCTORY_FEE_AMOUNT = 1000;

/**
 * Whether the £10 launch discount is running.
 *
 * ⚠️ ITS MEANING CHANGED ON 19 AUG 2026 — it no longer does what its old comment
 * said. It used to mean "`feeToChargePence` returns £10 for every claim and the
 * bands are dormant", i.e. it overrode the price for EVERYONE. It now decides one
 * thing only: **whether the launch cohort is chargeable at all**. The paid
 * cohort's bands are never affected by it.
 *
 * So flipping this to `false` does NOT re-price the launch cohort at £49/£99 — it
 * makes them FREE again, because they are chargeable only through the introductory
 * price. That is the deliberate direction: ending the introductory phase must not
 * silently charge a testimonial customer full price. `isBillingEligible` is where
 * it is read; `feeToChargePence` is flag-free so a stored mandate's price can
 * never drift from the figure the customer authorised.
 *
 * Rich: "once we get affiliate we can test different." Kept as a flag rather than
 * by editing the constants so the bands stay live, exported and tested throughout.
 */
export const INTRODUCTORY_PRICING_ACTIVE = true;

/**
 * The banded fee for a claim of this size, in pence. Pure; no flags, no cohort.
 *
 * `claimPence` is the ESTIMATED REFUND being claimed, in pence. Throws on a
 * non-integer, negative or non-finite figure rather than returning a price for
 * nonsense input — mirrors `calculateRefund`, which rejects an invalid total
 * instead of computing from it. A silent fallback here would be a figure we
 * charge someone.
 */
export function bandedFeePence(claimPence: number): number {
  if (!Number.isInteger(claimPence) || claimPence < 0) {
    throw new Error(
      "claimPence must be a non-negative integer number of pence",
    );
  }
  return claimPence >= FEE_BAND_BOUNDARY_PENCE
    ? QUIBO_FEE_AMOUNT
    : QUIBO_FEE_LOWER_BAND_AMOUNT;
}

/**
 * The amount to actually charge, in pence — THIS is what call sites use;
 * `bandedFeePence` is the band lookup underneath it.
 *
 * PRICE FOLLOWS THE COHORT, and nothing else: the launch cohort pays the flat
 * £10 review price whatever their claim, the paid cohort pays its published band.
 *
 * `cohort` is typed as `ChargeableCohort`, which is exactly what
 * `isBillingEligible` narrows to — so this cannot be called for an unpriced or
 * absent cohort without the gate having passed first. That is a compile-time
 * check, in the spirit of the `Reconciled<T>` brand in lib/expense-categorise.
 *
 * Reads NO flag, on purpose. `INTRODUCTORY_PRICING_ACTIVE` governs eligibility,
 * not arithmetic, so ending the introductory phase can never re-price a mandate
 * that was already authorised at £10.
 *
 * Validates the claim for BOTH cohorts, even though the launch price ignores it,
 * so a bad claim fails now rather than at the moment the discount ends.
 */
export function feeToChargePence(
  cohort: ChargeableCohort,
  claimPence: number,
): number {
  const banded = bandedFeePence(claimPence);
  return cohort === LAUNCH_COHORT ? INTRODUCTORY_FEE_AMOUNT : banded;
}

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
 * The cohort that pays the PUBLISHED BANDS (£49/£99). Everyone after the launch
 * cohort's allowance is used up.
 *
 * ⚠️ No longer "the ONLY cohort that is ever charged" — that was true until
 * 19 Aug 2026 and is the claim most likely to be repeated from memory. The launch
 * cohort is chargeable too, at £10.
 */
export const PAID_COHORT = "test-2" as const;

/**
 * The LAUNCH cohort — the first `LAUNCH_COHORT_ALLOWANCE` clients, who pay the
 * £10 review price rather than the bands.
 *
 * ⚠️ RENAMED FROM `FREE_COHORT` on 19 Aug 2026, because that name became a lie
 * about money code the moment Rich priced this cohort at £10. The STRING VALUE is
 * unchanged and must stay `"first-20"`: it is persisted in `leads.cohort` on
 * quibo-live (28 of 31 rows) and stored on `payments`, so changing it would
 * orphan every existing lead into an unrecognised — and therefore unchargeable —
 * cohort.
 */
export const LAUNCH_COHORT = "first-20" as const;

/**
 * The cohorts that have a price, and so can be charged. `isBillingEligible`
 * narrows to this, and `feeToChargePence` requires it — anything else (NULL, an
 * unknown string) has no price and no route to a charge.
 */
export type ChargeableCohort = typeof LAUNCH_COHORT | typeof PAID_COHORT;

/**
 * How many clients get the launch price before the published bands apply.
 * Gabriel, 12 Aug 2026: "we only charge once we've surpassed the first 20 clients."
 *
 * ⚠️ RENAMED FROM `FREE_CLIENT_ALLOWANCE`, and its meaning narrowed with it: this
 * is no longer an allowance of FREE clients, it is the size of the £10 cohort.
 * Surpassing it changes the price from £10 to £49/£99, not from nothing to
 * something.
 *
 * "Served" is counted as CLIENTS WITH AN AUTHORISED RETURN — distinct `lead_id` in
 * `return_authorisations`, the moment we hand a return over, which is also the
 * moment Rich's charge trigger fires. That is an interpretation, and the one place
 * to change if it is wrong; see lib/billing/cohort.ts. It fails in the cheap
 * direction: undercounting hands out more £10 places, never a £99 charge to
 * someone owed the discount.
 *
 * ⚠️ Known undercount: `return_authorisations` did not exist when the first
 * Facebook client (Andrew Bain) was served, so he is not in the ledger and does not
 * count toward the 20. The effect is one extra discounted client.
 */
export const LAUNCH_COHORT_ALLOWANCE = 20;

/**
 * The cohort a NEW lead should get, given how many clients we have already served.
 * Pure; the counting and the persistence live in lib/billing/cohort.ts.
 *
 * Strictly `<`, so the allowance is inclusive: with 20 served we have "surpassed the
 * first 20" and the next client pays the bands.
 */
export function cohortForServedCount(clientsServed: number): ChargeableCohort {
  return clientsServed < LAUNCH_COHORT_ALLOWANCE ? LAUNCH_COHORT : PAID_COHORT;
}

/**
 * Authoritative eligibility gate for creating a mandate or taking a charge.
 * Default-closed: an unrecognised or absent cohort is ALWAYS refused, so a NULL
 * from `resolveCohortForLead` (an outage, or one of the 3 NULL live leads) can
 * never reach a card.
 *
 * ⚠️ IT ADMITS TWO COHORTS NOW, not one — the deliberate widening of 19 Aug 2026.
 * The launch cohort is admitted ONLY while `INTRODUCTORY_PRICING_ACTIVE` holds,
 * which is what makes that flag a real one-line rollback to a free first-20 rather
 * than a cosmetic switch. The paid cohort is admitted whenever billing is on.
 *
 * Enumerating the chargeable cohorts (rather than refusing a deny-list) is the
 * safety property: a new cohort string added later is unchargeable until someone
 * gives it a price here on purpose.
 */
export function isBillingEligible(
  cohort: string | undefined | null,
): cohort is ChargeableCohort {
  if (!BILLING_ENABLED) return false;
  if (cohort === PAID_COHORT) return true;
  return INTRODUCTORY_PRICING_ACTIVE && cohort === LAUNCH_COHORT;
}

/**
 * REFUND GUARANTEE / MONEY-BACK — NOT BUILT.
 *
 * The customer-facing "money-back if we don't get you a refund" promise is a
 * later build, pending Aaron's (accountant) wording sign-off. Intentionally no
 * logic here — do not add refund-guarantee behaviour until the wording is signed
 * off. See docs/CLAUDE.md follow-ups.
 */
