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
 *      (`isBillingEligible`). ⚠️ This rule is now the ONLY thing standing between
 *      a real card and a real charge, because rule 2 has been spent — so treat
 *      `isBillingEligible` and `resolveCohortForLead` as load-bearing money code,
 *      not as configuration. The charge IS mounted in the live flow now
 *      (app/api/dashboard/authorise), which an earlier version of this note
 *      denied.
 *   2. Going live was a DELIBERATE one-line flip of `BILLING_ENABLED` to `true`.
 *      **DONE, 13 Aug 2026** — see the flag's own comment for what still stops a
 *      charge reaching a customer. This is no longer the safety net it describes.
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
 * WHAT THIS DOES NOT DO: it does **not** start charging anyone *today*.
 * `isBillingEligible` still requires `PAID_COHORT`, and `resolveCohortForLead`
 * hands out `FREE_COHORT` until `FREE_CLIENT_ALLOWANCE` (20) clients have been
 * served. On quibo-live that counter reads **0** — `return_authorisations`
 * exists there and holds 0 rows — so every lead resolves to `first-20` and
 * cannot be charged (28 of 31 live leads carry `first-20`; the other 3 are NULL,
 * which `isBillingEligible` also refuses). `payments` is 0 rows: no card has
 * ever been saved and no charge attempted.
 *
 * ⚠️ THAT IS ONE MECHANISM NOW, NOT THREE. This comment used to list three
 * independent brakes, and CLAUDE.md repeated them. Measured against quibo-live on
 * **18 Aug 2026**, TWO OF THE THREE WERE ALREADY FALSE — do not reinstate them
 * from memory, and do not infer them from the release history, which is what
 * produced the wrong versions in the first place:
 *
 *   1. LAPSED. Said to be: `CUSTOMER_DASHBOARD_ENABLED` unset in BOTH wrangler
 *      environments, 404-ing /dashboard and /dashboard/questions. It is in fact
 *      `"true"` in both (wrangler.jsonc:104 production, :303 preview) and on
 *      `main` — staging in #289, production in #306 — so the mandate form and
 *      the authorise route, where the charge fires, ARE reachable in production.
 *   2. LAPSED. Said to be: `leads.cohort` and `return_authorisations` missing
 *      from quibo-live, so `servedClientCount()` errors, `resolveCohortForLead`
 *      returns null and `isBillingEligible` refuses. Both exist on live now (the
 *      12 Aug migrations shipped with release #305 on 14 Aug), so that
 *      fail-closed path cannot trigger. It is still a real design property of
 *      `resolveCohortForLead`; it is simply no longer what protects anyone.
 *   3. HOLDS — and is doing the whole job on its own: twenty clients must
 *      actually be served before `cohortForServedCount` returns `PAID_COHORT`.
 *
 * Read (3) as a countdown, not a wall. It is a COUNTER THAT OPENS BY ITSELF: no
 * flag flip stands between here and a real charge, because `cohortForServedCount`
 * hands out `PAID_COHORT` unaided once 20 returns have been authorised, so the
 * first lead arriving after the 20th authorisation is chargeable. Write-once
 * means nobody already assigned free is ever re-priced.
 *
 * So this flag being `true` is necessary but not sufficient — and what makes it
 * insufficient is now a single served-count resolution plus `isBillingEligible`,
 * exactly as HARD SAFETY RULE 1 above says. Treat both as money code. Reverting
 * this flag is still a one-line change, and nothing persisted depends on it.
 */
export const BILLING_ENABLED = true;

/**
 * The STANDARD fee, in PENCE (Stripe's smallest-currency-unit convention) — the
 * upper of two bands, and the price quoted in marketing copy ("flat fee from
 * £99", app/page.tsx). 9900 = £99.00.
 *
 * NOT necessarily the amount charged: see `feeToChargePence`. The fee is banded
 * by claim size, and an introductory price currently overrides both bands.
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
 * Introductory price in pence, given in exchange for a video review.
 * 1000 = £10.00.
 *
 * Rich, 12 Aug 2026: "We give them the discount as long as they do us video
 * review, if not they ask why only £10 we use it as we need reviews". Note the
 * review is NOT enforced: it happens after the charge, so there is no gate and no
 * clawback — the low price is simply the leverage for asking. If that should
 * change, it is a product decision, not a tidy-up.
 *
 * This is NOT tied to the free First-20 cohort, who were promised a free check in
 * exchange for a video and must never be charged at all (see `isBillingEligible`).
 */
export const INTRODUCTORY_FEE_AMOUNT = 1000;

/**
 * While `true`, `feeToChargePence` returns `INTRODUCTORY_FEE_AMOUNT` for every
 * claim and the bands are dormant. Flipping it to `false` is the one-line end of
 * the introductory phase — Rich: "once we get affiliate we can test different".
 *
 * Kept as a flag rather than by editing the band constants so the bands stay
 * live, exported and tested throughout the introductory period.
 */
export const INTRODUCTORY_PRICING_ACTIVE = true;

/**
 * The banded fee for a claim of this size, in pence. Pure; no flags.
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
 * The amount to actually charge for a claim of this size, in pence. THIS is what
 * call sites use; `bandedFeePence` is the band lookup underneath it.
 *
 * Validates even while the introductory price ignores the claim, so a bad claim
 * fails now rather than at the moment the flag is switched off.
 */
export function feeToChargePence(claimPence: number): number {
  const banded = bandedFeePence(claimPence);
  return INTRODUCTORY_PRICING_ACTIVE ? INTRODUCTORY_FEE_AMOUNT : banded;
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
 * The ONLY cohort that is ever charged. First-20 (and anything else) is free and
 * must never reach a charge. The caller tags its flow with a cohort string and
 * `isBillingEligible` refuses everything but this value.
 */
export const PAID_COHORT = "test-2" as const;

/**
 * The FREE launch cohort. Never chargeable — `isBillingEligible` admits only
 * `PAID_COHORT`, so this is documentation with teeth rather than a second gate.
 */
export const FREE_COHORT = "first-20" as const;

/**
 * How many clients we serve free before anyone is charged. Gabriel, 12 Aug 2026:
 * "we only charge once we've surpassed the first 20 clients."
 *
 * "Served" is counted as CLIENTS WITH AN AUTHORISED RETURN — distinct `lead_id` in
 * `return_authorisations`, the moment we hand a return over, which is also the
 * moment Rich's charge trigger fires. That is an interpretation, and the one place
 * to change if it is wrong; see lib/billing/cohort.ts. It fails in the safe
 * direction: undercounting hands out more free work, it never charges someone who
 * should be free.
 *
 * ⚠️ Known undercount: `return_authorisations` did not exist when the first
 * Facebook client (Andrew Bain) was served, so he is not in the ledger and does not
 * count toward the 20. The effect is one extra free client, not a wrongful charge.
 */
export const FREE_CLIENT_ALLOWANCE = 20;

/**
 * The cohort a NEW lead should get, given how many clients we have already served.
 * Pure; the counting and the persistence live in lib/billing/cohort.ts.
 *
 * Strictly `<`, so the allowance is inclusive: with 20 served we have "surpassed the
 * first 20" and the next client is chargeable.
 */
export function cohortForServedCount(
  clientsServed: number,
): typeof FREE_COHORT | typeof PAID_COHORT {
  return clientsServed < FREE_CLIENT_ALLOWANCE ? FREE_COHORT : PAID_COHORT;
}

/**
 * Authoritative eligibility gate for creating a mandate or taking a charge.
 * Default-closed: returns `true` ONLY when billing is enabled AND the cohort is
 * the paid cohort. Any other cohort (notably the free First-20) → `false`.
 */
export function isBillingEligible(
  cohort: string | undefined | null,
): cohort is typeof PAID_COHORT {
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
