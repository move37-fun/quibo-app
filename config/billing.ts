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
 *      `resolveCohortForLead` returns when the served count cannot be read. NULL is
 *      now a fail-closed path only, NOT a description of any live row: the 3 rows
 *      that used to carry it were backfilled to `internal` on 19 Aug 2026, so the
 *      live census reads 28 `first-20` + 3 `internal` and nothing NULL. This
 *      REPLACES the older rule "the FREE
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
 * WHAT ACTUALLY STOPS A £10 CHARGE NOW, in full:
 *   1. This flag. It is `true`.
 *   2. `isBillingEligible` — refuses any cohort we have not priced, NULL included.
 *      That is what keeps `INTERNAL_COHORT` (our own three walk-through rows)
 *      unchargeable.
 *   3. `INTRODUCTORY_PRICING_ACTIVE` — the one-line way back to a free first-20.
 *   4. A saved mandate. No card, no charge: `payments` was 0 rows on quibo-live at
 *      18 Aug 2026, so the first mandate is still ahead of us, not behind.
 *
 * TWO OLDER "NOTHING CAN BE CHARGED YET" REASONS HAVE LAPSED — do not reinstate
 * them from memory, and do not infer them from the release history, which is what
 * produced the wrong version of this comment twice:
 *   • LAPSED. `CUSTOMER_DASHBOARD_ENABLED` was said to be unset in BOTH wrangler
 *     environments, 404-ing /dashboard and /dashboard/questions. It is `"true"` in
 *     both (wrangler.jsonc:104 production, :303 preview) and on `main` — staging in
 *     #289, production in #306 — so the mandate form and the authorise route, where
 *     the charge fires, ARE reachable in production.
 *   • LAPSED. `leads.cohort` and `return_authorisations` were said to be missing
 *     from quibo-live, so `servedClientCount()` errored, `resolveCohortForLead`
 *     returned null and the gate refused. Both exist on live (the 12 Aug migrations
 *     shipped with release #305 on 14 Aug), so that fail-closed path cannot
 *     trigger. It is still a real design property; it protects nobody today.
 *
 * ⚠️ AND THE SERVED-CLIENT COUNTER IS NOT A BRAKE ON *WHETHER* ANYONE IS CHARGED —
 * it never was one again after the launch cohort was priced, and as of 19 Aug 2026
 * it no longer opens by itself either. Two changes landed the same day and they
 * point in opposite directions, so hold both:
 *   • The launch cohort became chargeable at £10, so crossing 20 no longer decides
 *     whether money moves — only WHICH of the two prices a new lead gets.
 *   • `PAID_COHORT_ASSIGNMENT_ENABLED` (`false`) now gates the promotion, so
 *     `cohortForServedCount` no longer hands out `PAID_COHORT` on a row count with
 *     no human in the loop.
 *
 * NET EFFECT, and it is the single most useful fact in this file: **£10 is the only
 * price that can currently be charged.** Every lead resolves to the launch cohort
 * whatever the served count, so the £49/£99 bands are unreachable until someone
 * deliberately flips `PAID_COHORT_ASSIGNMENT_ENABLED`. Write-once means nobody
 * already assigned is ever re-priced.
 *
 * So this flag being `true` is necessary but not sufficient, exactly as HARD SAFETY
 * RULE 1 above says. Treat `isBillingEligible`, `feeToChargePence`,
 * `resolveCohortForLead` and `PAID_COHORT_ASSIGNMENT_ENABLED` as money code.
 * Reverting this flag is still a one-line change, and nothing persisted depends on
 * it.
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
 * quibo-live and stored on `payments`, so changing it would orphan every existing
 * lead into an unrecognised — and therefore unchargeable — cohort.
 *
 * ⚠️ THIS NOW MEANS NEW LEADS ONLY. The 28 July 2026 Meta leads that used to carry
 * it were moved to `LEGACY_FREE_COHORT` on 19 Aug 2026 — read that constant before
 * assuming anything about who is in here, because the two populations were promised
 * different things and briefly shared this one string.
 */
export const LAUNCH_COHORT = "first-20" as const;

/**
 * The 28 leads acquired through the July 2026 Meta campaign `Quibo_UK_First20_Leads`,
 * held apart from `LAUNCH_COHORT` and NEVER chargeable.
 *
 * WHY THIS EXISTS. `LAUNCH_COHORT` was priced at £10 by #336, and
 * `resolveCohortForLead` assigns that same cohort to every NEW lead (the served count
 * is 0, so `cohortForServedCount` returns it). That left one string meaning two
 * different things: "acquired in July under a launch offer we can no longer
 * reconstruct" and "new lead who pays £10". Charging the second group is uncontroversial
 * — nobody promised them a free check. Charging the first group might be charging on a
 * promise we made and cannot produce.
 *
 * ⚠️ AND WE CANNOT CHECK WHAT THEY WERE PROMISED, which is the whole reason this is a
 * separate, unchargeable cohort rather than a resolved question.
 * `lead_import_batches` on quibo-live records `consent_statement` NULL and
 * `consent_statement_source` `'not_captured'`, and its note says the export carried no
 * consent, privacy or terms column and the Meta form was already superseded with no
 * version history — so "the verbatim wording shown to these leads is not recoverable
 * from what we hold". Two readings of Rich's messages coexist in the task log: "the £10
 * for first 20 customers" (11 Aug) against a review-conditional discount that left the
 * existing cohort free (12 Aug). This constant makes the disagreement moot instead of
 * betting a real charge on the winner.
 *
 * Gabriel, 19 Aug 2026, on why this is the cheap move rather than a question for Rich:
 * those 28 are a month old with 0 authorisations and will "probably never reply", and
 * the leads that matter are the new ones — which keep `LAUNCH_COHORT` and its £10.
 *
 * NOT in `ChargeableCohort`, so `isBillingEligible` refuses it by construction and
 * `feeToChargePence` will not type-check against it. It does NOT interact with
 * `LAUNCH_COHORT_ALLOWANCE`: that counts authorised returns in `return_authorisations`,
 * not rows in any cohort, so moving these 28 frees no launch place and consumes none.
 * If one of them ever does come back and is served, they are served free.
 */
export const LEGACY_FREE_COHORT = "first-20-free" as const;

/**
 * Rows that are OURS, not a customer's — staff and accountant walk-throughs of the
 * live flow. Never chargeable, and that is now load-bearing rather than incidental:
 * `isBillingEligible` enumerates the priced cohorts and this is not one, so labelling
 * a row `internal` is what keeps it out of the charge path.
 *
 * ⚠️ ITS ORIGINAL JUSTIFICATION HAS SHARPENED, not weakened. It was written as
 * "deliberately NOT the free cohort, because `FREE_CLIENT_ALLOWANCE` is a promise
 * about how many real subbies we serve free, so parking our own test rows there would
 * spend the allowance on ourselves." The launch cohort is no longer free — it is
 * priced at £10 — so filing a staff row there would now also mean **trying to charge
 * ourselves £10**, on top of spending a launch place. Both reasons point the same way.
 *
 * On quibo-live this labels the three 31 Jul 2026 `plumber-tax-calculator` leads —
 * two Aaron (aaron@ablm.co.uk, the accountant) and one Gabriel, submitted within
 * three and a half minutes of each other with no documents and no follow-through.
 * They were the only rows the 20260812130000_leads_cohort backfill left NULL, because
 * it keyed on the Meta import campaign and these came through the web form.
 *
 * ✅ APPLIED 19 Aug 2026 — those three rows carry `internal` on quibo-live and no lead
 * is NULL any more (verified after the fact: the 28 Meta `first-20` rows were
 * untouched). Run by hand in the Supabase SQL editor rather than as a migration,
 * because the `supabase-live` MCP is `--read-only` by design — so it appears in no
 * migration history, and docs/stripe-go-live.md §8 is the only record of it.
 *
 * WHY IT WAS WORTH LABELLING, when NULL is refused too: `resolveCohortForLead` ASSIGNS
 * a cohort to any lead that lacks one, from the served count at that moment. So NULL
 * was not a resting state — it was "undecided, and will be decided later by whatever
 * the count happens to say". That mattered more once the launch cohort was priced:
 * an unlabelled staff row would have been assigned it and charged £10.
 */
export const INTERNAL_COHORT = "internal" as const;

/**
 * The cohorts that have a price, and so can be charged. `isBillingEligible`
 * narrows to this, and `feeToChargePence` requires it — anything else (NULL,
 * `INTERNAL_COHORT`, `LEGACY_FREE_COHORT`, an unknown string) has no price and no
 * route to a charge.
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
 * count toward the allowance. The effect is one extra discounted client. Inert while
 * the allowance is 0 — it matters again only if places are ever reopened.
 *
 * ⚠️ **RETIRED TO 0 ON 28 AUG 2026 — THERE ARE NO £10 PLACES LEFT.** Rich put the
 * £10-versus-£50 question back to Gabriel that afternoon ("I want u decide if £10 or
 * £50 … I just trying think how testing with £10 helps now its built we need get them
 * on paying somehow or it dont work"), and the decision was to retire the £10 and
 * charge the bands already published on `/` and `/terms`, ahead of the third Facebook
 * campaign. Rich also floated "£99 half price for next 20 customers £49" — that was
 * NOT taken: it is a launch discount, whereas `bandedFeePence` splits on CLAIM SIZE,
 * and adding a second, time-limited structure over the top is a discount we would
 * have to withdraw. Do not implement it without a fresh decision.
 *
 * ⚠️ **0 IS LOAD-BEARING, AND IT IS HALF OF A PAIR.** Flipping
 * `PAID_COHORT_ASSIGNMENT_ENABLED` alone would NOT have charged anyone the bands:
 * `cohortForServedCount` promotes only once `clientsServed >= LAUNCH_COHORT_ALLOWANCE`,
 * and the live ledger held ONE authorised return, so the next 19 leads would have been
 * assigned £10 — and kept it for good, since assignment is write-once. Both lines had
 * to move together, and reverting either one alone puts new leads back on £10.
 *
 * TO REOPEN £10 PLACES: set this back to 20 (or any positive number). Because
 * `cohortForServedCount` uses a strict `<`, the value is the count of places, so 0
 * means none and the bands apply from the first new lead.
 *
 * EXISTING ROWS ARE UNTOUCHED, by design — cohorts are write-once, so the 28
 * `first-20-free`, the 5 `internal` and the one `first-20` mandate saved on the
 * morning of 28 Aug 2026 all keep the cohort and the price they already carry. This
 * change reaches NEW leads only, which is why it needed no data migration.
 */
export const LAUNCH_COHORT_ALLOWANCE = 0;

/**
 * Whether the paid cohort may be handed out at all. While `false`, crossing
 * `LAUNCH_COHORT_ALLOWANCE` promotes nobody — every new lead still gets the launch
 * cohort — so the served count decides WHEN the BANDS may start applying, never THAT
 * they do.
 *
 * Same shape as `SECOND_CHECK_SIGNED_OFF`, `RATES_SIGNED_OFF` and `BANK_FEED_ENABLED`:
 * the dangerous path stays closed by default and opens as a deliberate, reviewable
 * one-line change.
 *
 * ⚠️ WHAT THIS FLAG STOPS, PRECISELY — and it is LESS than the version of this
 * comment written hours earlier on 19 Aug 2026 claimed. That version said it "is the
 * reason no card can be charged today", which was true when written and false by the
 * end of the same day: the launch cohort was priced at £10 in the same release, so
 * cards CAN be charged today, at £10, and this flag does not stand in their way. What
 * it stops is the £49/£99 BANDS being handed to anyone. Both statements were correct
 * in sequence, which is exactly how this file has gone stale before — so state the
 * scope, not the reassurance.
 *
 * It was added because `cohortForServedCount` was the ONLY consequential transition
 * in this repo that opened itself — every other one (tax bands, the SA110 pages, the
 * SA103S overlay, the expense taxonomy, second-check flags, the bank feed, billing
 * itself) requires a human to flip a line. Three things were wrong with letting a row
 * count be the trigger, and all three still hold for the promotion to the bands:
 *
 *   1. The count is an INTERPRETATION, and a known-imperfect one. "Served" means a
 *      distinct `lead_id` in `return_authorisations`, and that table did not exist
 *      when the first Facebook client was served, so he is missing from it (see
 *      `LAUNCH_COHORT_ALLOWANCE`). An approximation is fine for deciding how much
 *      discounted work we have done; it is not fine as the trigger that moves a
 *      customer from £10 to £99.
 *   2. Nothing WATCHES it. There is no alert on the 20th authorisation, so the first
 *      real charge would have been discovered afterwards, in Stripe.
 *   3. Charging is not only a counting question. The money-back guarantee the
 *      marketing copy implies is still NOT BUILT (see the note at the foot of this
 *      file), and the charge appears on a statement as MOVE37 before QUIBO on a
 *      shared account. A counter knows none of that.
 *
 * WHICH WAY THIS FAILS. Forgetting to flip it means new leads keep being assigned
 * the launch cohort at £10, and because that assignment is write-once they keep that
 * price even after it opens — real revenue, permanently forgone (£89 a head, not the
 * whole fee). That is the direction this codebase has already chosen twice in as many
 * files: `LAUNCH_COHORT_ALLOWANCE` says "undercounting hands out more discounted
 * work, never a £99 charge to someone owed the discount", and `resolveCohortForLead`
 * fails closed for the same reason. Charging a
 * subbie who believed the check was free costs trust and invites a chargeback
 * against an unrecognisable descriptor; not charging one costs £10.
 *
 * TO OPEN IT: confirm the served count against quibo-live by hand rather than
 * trusting this comment (docs/stripe-go-live.md §8), then flip this line in a PR —
 * so the day Quibo started charging is a reviewable commit and not a row count.
 *
 * ✅ **OPENED ON 28 AUG 2026, and the served count WAS confirmed by hand first** —
 * one distinct `lead_id` in `return_authorisations` on quibo-live (the 21 Aug
 * rehearsal), read over the read-only `supabase-live` connection. So the paragraph
 * above was followed, not skipped: this is the reviewable commit it asks for.
 *
 * ⚠️ **THIS LINE ALONE CHANGED NOTHING, AND THAT IS THE TRAP THIS NOTE EXISTS FOR.**
 * With the allowance still at 20 and one client served, `cohortForServedCount` would
 * have kept returning `LAUNCH_COHORT` for the next 19 leads — so opening the gate
 * would have looked like switching to £49/£99 while every campaign-3 lead was quietly
 * assigned £10 and, assignment being write-once, kept it permanently. The gate is
 * PERMISSION for the bands; `LAUNCH_COHORT_ALLOWANCE` (now 0) is what makes them
 * apply. Read the two together, and never flip one expecting a price change.
 *
 * WHAT NOW STOPS A CHARGE, since this flag is spent as a brake: `BILLING_ENABLED`,
 * `isBillingEligible` refusing unpriced cohorts (NULL, `internal` and
 * `first-20-free` included), and the absence of a saved mandate. The one-line
 * rollback to £10 for new leads is `LAUNCH_COHORT_ALLOWANCE`, not this.
 */
export const PAID_COHORT_ASSIGNMENT_ENABLED = true;

/**
 * The cohort a NEW lead should get, given how many clients we have already served
 * and whether the paid cohort is open. Pure, with the gate passed IN rather than
 * read from the module, so the threshold arithmetic stays asserted in both states
 * while the real gate is shut — the same reason `evaluateSecondCheck` takes its
 * thresholds as an argument. `resolveCohortForLead` is the one door that supplies
 * the real `PAID_COHORT_ASSIGNMENT_ENABLED`.
 *
 * Strictly `<`, so the allowance is inclusive: with 20 served we have "surpassed the
 * first 20" and the next client pays the BANDS instead of the £10 — if
 * `paidCohortOpen` says so. While it is shut, everyone stays on the launch price.
 */
export function cohortForServedCount(
  clientsServed: number,
  paidCohortOpen: boolean,
): ChargeableCohort {
  if (!paidCohortOpen) return LAUNCH_COHORT;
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
