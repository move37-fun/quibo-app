---
paths:
  - "lib/billing/**"
  - "lib/stripe/**"
  - "config/billing.ts"
  - "app/api/billing/**"
  - "app/api/stripe/**"
  - "components/billing/**"
---

# Billing (Stripe) — £99 for every new mandate

As of 4 Nov 2026, `createMandate` uses `QUIBO_FEE_AMOUNT` (£99) for every
chargeable cohort and every claim size. Old £10/£49 payment rows retain their
stored amount; an unpaid old-price mandate requires a new £99 confirmation.
`first-20-free` and `internal` remain unchargeable. Dated pricing decisions
below describe history, not the current price.

## WhatsApp payment confirmations (October 2026)

After persisting a verified `payment_intent.succeeded`, the Stripe webhook calls
`lib/billing/payment-receipt.ts`. An approved utility template is configured through
`META_WHATSAPP_PAYMENT_GUIDE_TEMPLATE` (direct Meta) or `WHATSAPP_PAYMENT_GUIDE_TEMPLATE_SID`
(Twilio). Unset means off. Apply `20261020093000_payment_receipts.sql` before enabling.
The sender uses the stored GBP fee and mobile, requires explicit WhatsApp permission,
and honours number-wide STOP suppression. Receipts are transactional, with no marketing.

The unique `payment_receipts.payment_id` reservation prevents concurrent or repeated
Stripe events from sending twice. Failures before reservation return 503 for Stripe
retry. A transport that proves no message POST was attempted marks the receipt
`retryable`; only this state may be atomically reclaimed with a fresh token. A provider
timeout after submission is recorded as `uncertain`, never blindly
resent. `accepted` is provider acceptance, not handset delivery. The provider ID connects
to the existing inbox delivery callbacks. A crash can leave `claimed`; review those and
`uncertain` rows against provider history before any manual resend. No cron retries
and no historical customer backfill are introduced.

Receipts link to `GET /api/paid-return/[token]`. This is an independent read-only
capability, stored as a SHA-256 digest, with no fixed expiry. The route redirects
to `/upload/receipt/[token]`, which rechecks revocation and successful payment, then
reads the exact payment-bound authorisation as an illustrated filing guide. The sender binds the paid original before issuing its receipt,
even when customer revisions are off. It grants no upload, answer, preparation or payment permissions.
`POST /api/prepared-return?format=boxes` accepts `downloadToken` for this read-only
path. Generated PDF and preflight requests return 410. Mixed ownership and revision selectors
are refused. Upload-token expiry
and revocation remain unchanged; revoke the receipt separately with
`payment_receipts.revoked_at`. The erasure policy includes removal of this capability.
Historical PDF storage still expires after 30 days; retained figures support the purchased guide. Stored artifacts and form assets remain for audit and rollback, without PDF download access.

Provisioning: `node scripts/submit-whatsapp-payment-template.mjs` previews exact wording
and placeholder samples without a network request. `--yes` submits to the Meta account
in the environment (never sends a customer message). After Meta reports APPROVED and
UTILITY, set `META_WHATSAPP_PAYMENT_GUIDE_TEMPLATE=meta:payment_confirmation_guide_v3:en_GB` in the
intended Worker environment. For Twilio, create the same three-variable utility body and
configure its HX content SID in `WHATSAPP_PAYMENT_GUIDE_TEMPLATE_SID` instead. Legacy
table/PDF-template keys never enable sends. As of 22 October 2026, Meta approved the
new guide template and it is configured in staging and production (#775, #778).
A signed Stripe test-mode event replay sent one staging receipt to the test handset;
Meta marked it delivered and its private guide URL returned 200. No live payment was
made for this template rollout. The outdated `payment_guide_receipt_v1` remains unused.
Template requirements: [WhatsApp templates](https://www.twilio.com/docs/whatsapp/tutorial/send-whatsapp-notification-messages-templates).
Stripe delivery semantics: [webhooks](https://docs.stripe.com/webhooks).

## Current customer flow, 12 October 2026

On Form, the priced card-entry button confirms Stripe setup and immediately awaits
authorisation/charge using that exact payment record, including replacement cards.
Keep the button disabled with an inline spinner throughout both requests. Never
charge before Stripe confirms setup or bypass the declaration and phone-code gates.
Save-only card callers retain their separate confirmation.

The final priced action follows the saved card and declaration directly. High-figure thresholds no longer gate payment or create customer warning acknowledgements. Successful payment unlocks the illustrated HMRC filing guide with frozen figures immediately. Paid customers must contact support for changes: Documents and Questions redirect to Form, answer/disposition edits and customer amendment start/publish requests are refused. Existing published versions remain viewable as guides. Paid token guides remain available when `TOKEN_JOURNEY_STEPPED` is off; that exception never enables a new purchase.

The upload RPC also refuses new paid-case evidence. Apply `20261012160000_paid_case_document_lock.sql` before deploying, alongside the token upload routes' early paid checks.


> Deep-reference detail moved out of [CLAUDE.md](../../CLAUDE.md) to keep it lean.
> Paths below are relative to this file (`.claude/rules/`), i.e. `../../` is the repo root.
> **Scoped:** the `paths` frontmatter means this file loads only when Claude works with the
> matching files, instead of in every session.

A **one-off fee** charged when the customer confirms the priced payment action, via a saved-card mandate. ⚠️ **This is no longer a test-mode-only build:** the live keys ARE wired on production (both secrets 12 Aug 2026, publishable key in #277 on 13 Aug) and `BILLING_ENABLED` is `true`. **Staging** stays on test keys. The live account/entity/bank setup happens outside the repo.

⛔ **"First-20 stays free — the charge path can never fire for it" WAS TRUE UNTIL 19 AUG 2026 AND IS NOW WRONG.** Rich priced that cohort at £10 on 12 Aug 2026 ("We give them the discount as long as they do us video review"), so **both cohorts are chargeable, at different prices**: `first-20` (`LAUNCH_COHORT`) pays a flat **£10** whatever the claim, `test-2` (`PAID_COHORT`) pays the published **£49/£99** bands. The two were **inverted** in code until then — `feeToChargePence` returned £10 for every cohort while `isBillingEligible` admitted `PAID_COHORT` alone — so the £10 was attached to exactly the wrong group in both directions. Nobody had been charged either figure (`payments` 0 rows), so there was nothing to unwind; **do not restore either half.**

- **Config gate** — [config/billing.ts](config/billing.ts): `BILLING_ENABLED` (**`true` since 13 Aug 2026** — spent, so it is not the safety net older notes describe), `QUIBO_FEE_CURRENCY`, `PAID_COHORT = "test-2"`, `LAUNCH_COHORT = "first-20"`, and `isBillingEligible(cohort)` — the authoritative default-closed gate. It now **enumerates two chargeable cohorts**: `BILLING_ENABLED && (cohort === PAID_COHORT || (INTRODUCTORY_PRICING_ACTIVE && cohort === LAUNCH_COHORT))`. Enumerating rather than deny-listing is the safety property — a cohort string added later is unchargeable until someone prices it on purpose — and it is what keeps NULL and `INTERNAL_COHORT = "internal"` (the 3 staff walk-through rows) out of the charge path, along with any outage in `resolveCohortForLead`. **Never store the fee in Supabase.** The refund-guarantee / money-back promise is deliberately **not built** (pending Aaron's wording), only commented.
  - ⛔ **THE £10 LAUNCH OFFER IS CLOSED — 29 Aug 2026 — AND A NEW LEAD PAYS THE £49/£99 BANDS.** Rich ended it in the Gmail thread "Update" (he put £10-vs-£50 to Gabriel and floated a half-price-off-£99 discount; Gabriel's reply ended the £10, skipped the discount and kept the published bands, and Rich's inline reply the same morning touched everything *except* pricing — so it is decided, not pending). **It took TWO lines and each alone is a trap:** `LAUNCH_COHORT_ALLOWANCE` 20 → **`0`** (an offer withdrawn, not a count that ran out — *one* client had been served) *and* `PAID_COHORT_ASSIGNMENT_ENABLED` → **`true`** (which alone does nothing, because `cohortForServedCount` also needs `served >= LAUNCH_COHORT_ALLOWANCE`). ⚠️ **`INTRODUCTORY_PRICING_ACTIVE` STAYS `true` and is NOT the lever** — it decides whether `LAUNCH_COHORT` is chargeable *at all*, so flipping it makes that cohort **free**, not banded; that direction is deliberate, so ending the introductory phase can never silently charge a testimonial customer full price. ⚠️ **To reopen the offer, raise the allowance too** — reverting the assignment flag alone puts every new lead back on `first-20` at £10. **Nobody was repriced:** all three uncohorted/launch rows on quibo-live were Gabriel's own rehearsals (`gabriel+subcontractor3-4@move37.fun`, 28 Aug), including the one holding a saved £10 mandate, so no real customer had ever been assigned a cohort or charged. One customer-facing surface moved with it — [components/upload/NextStepsPanel.tsx](../../components/upload/NextStepsPanel.tsx), which read the £10 from config and now names both bands and the inclusive £999 boundary. ⛔ **It was described here as "the only page naming a price" and it never was.** Four surfaces publish the price list and all four move together: `NextStepsPanel` (from config), [app/terms/page.tsx](../../app/terms/page.tsx) §2, [app/page.tsx](../../app/page.tsx)'s FAQ answer, and [components/TrustStrip.tsx](../../components/TrustStrip.tsx)'s "Fixed fee from £49". **The last three are HARD-CODED literals, so a config change moves none of them** — which is the failure the original sentence existed to prevent and was, by naming one file, causing. Corrected 16 Sep 2026; see [CLAUDE.md](../../CLAUDE.md)'s billing section for the grepped list.
  - **What stops a charge — the 19 Aug reasoning, now spent on both sides.** Pricing the launch cohort made money movable; `PAID_COHORT_ASSIGNMENT_ENABLED` stopped the bands being handed out on a row count. That flag is now **open** and the cohort it protected is **closed**, so neither half describes a live brake. What is left: the gate refusing unpriced cohorts (NULL, `INTERNAL_COHORT`, `LEGACY_FREE_COHORT`), and the absence of a saved mandate. ⚠️ **Not the 28 July leads** — moved to `first-20-free` on 19 Aug 2026 and unchargeable, so the "~28 live `first-20` leads are chargeable" claim this bullet once carried is false. The exposure is the NEXT NEW lead, which now saves a card at **£49 or £99**. That is why the Stripe entry in [config/subprocessors.ts](../../config/subprocessors.ts) flipped from `planned` to `active` ahead of the first card rather than after it — early is safe there, late is the compliance gap. ⚠️ **`payments` is no longer 0 rows on quibo-live** (2 as at 1 Sep 2026, both rehearsals) — re-count via [docs/stripe-go-live.md](../../docs/stripe-go-live.md) §8 rather than repeating any census in prose.
  - ✅ **The `internal` backfill IS applied on quibo-live (19 Aug 2026).** The 3 formerly NULL rows (two Aaron, one Gabriel, 31 Jul 2026 walk-throughs) carry `internal`; the census is 28 `first-20` + 3 `internal`, nothing NULL. It mattered that this landed: NULL was **not a resting state** — `resolveCohortForLead` assigns a cohort to any lead lacking one — and once the launch cohort was priced at £10, an unlabelled staff row re-entering the flow would have been asked to save a card. Hand-run in the SQL editor, not a migration (the `supabase-live` MCP is read-only), so [docs/stripe-go-live.md](../../docs/stripe-go-live.md) §8 is the only record of it.
  - ✅ **`LEGACY_FREE_COHORT = "first-20-free"` splits the 28 July Meta leads out of the £10 launch cohort — code AND rows both done, 19 Aug 2026** (rows hand-run on quibo-live, since `supabase-live` is read-only; verified afterwards as 28 `first-20-free` + 3 `internal`, 0 `first-20`, 0 NULL). Why: #336 priced `first-20` at £10, and `resolveCohortForLead` assigns that same cohort to every NEW lead, so the string meant two populations with different promises. Charging a new lead £10 is fine; charging the July 28 might be charging on a promise we cannot produce — `lead_import_batches.consent_statement` is NULL with source `not_captured`, and the wording shown to them is unrecoverable. Not in `ChargeableCohort`, so `isBillingEligible` refuses it and `feeToChargePence` will not type-check against it. No interaction with `LAUNCH_COHORT_ALLOWANCE` (that counts `return_authorizations` rows, not cohort membership). SQL in [docs/stripe-go-live.md](../../docs/stripe-go-live.md) §8.
- **Pricing follows the COHORT, and the price is NOT a constant.** `feeToChargePence(cohort, claimPence)` is what call sites use; `bandedFeePence` is the band lookup underneath. The launch cohort gets `INTRODUCTORY_FEE_AMOUNT` (£10) flat, whatever the claim; the paid cohort gets £49 (`QUIBO_FEE_LOWER_BAND_AMOUNT`) below a £999 claim and £99 (`QUIBO_FEE_AMOUNT`) at `FEE_BAND_BOUNDARY_PENCE` and over — Rich, 12 Aug 2026, boundary moved down from £2,000 on the acquisition economics. The video review is **not enforced** (it happens after the charge — no gate, no clawback). Both functions **throw** on an invalid claim rather than returning a price, mirroring `calculateRefund`, and `feeToChargePence` validates for both cohorts so a bad claim fails now rather than when the discount ends. ⚠️ `feeToChargePence` reads **no flag**: `INTRODUCTORY_PRICING_ACTIVE` governs eligibility, not arithmetic, so ending the introductory phase can never re-price a mandate already authorised at £10 — and it makes the launch cohort **free again**, never £49/£99. ⚠️ A percentage of the refund was explicitly **rejected** — it reads as contingent-fee work, and we are not agents. Do not collapse the bands into one.
- **The cohort is SERVER-DETERMINED and never read from a request body.** This is the load-bearing safety property, not a style preference. `leads.cohort` (nullable, no default; `isBillingEligible` refuses NULL) is the single source of truth. On quibo-live at 19 Aug 2026, 28 of 31 leads carry `first-20-free` and 3 carry `internal`, with **none NULL and none `first-20`** — so "every existing lead is NULL", which this bullet used to say, is doubly stale. Both live values are unchargeable; `first-20` is NOT (£10, since #336), which is exactly why those 28 were moved off it, and it is the cohort every NEW lead is assigned. `createMandate` requires a `leadId` and resolves the cohort via `LeadStore.cohortFor(leadId)`; `chargeFilingFee` gates on `record.cohort`, the value stored when that mandate was created. Neither takes a cohort argument, and both routes **ignore** any `cohort` in the body. Before this, both read it straight from the request, so a caller naming `"test-2"` for a First-20 lead would have passed the gate — the same hole `lib/leads/store.ts` already closes for `campaign` (*"a caller that could name its own campaign could fabricate attribution it never earned"*) and `consentMethod`, but with charging someone we promised a free check as the consequence. `cohortFor` deliberately selects only that one column so a billing lookup cannot pull PII into the charge path. `isBillingEligible` is a type predicate (`cohort is ChargeableCohort`), so passing the gate narrows the type — which is what lets the narrowed value be handed to `feeToChargePence`, making "priced without being gated" a **compile error** rather than a convention.
- **Who gets which cohort — [lib/billing/cohort.ts](lib/billing/cohort.ts) `resolveCohortForLead`.** Gabriel, 12 Aug 2026: *"we only charge once we've surpassed the first 20 clients."* A lead with no cohort gets `LAUNCH_COHORT` while fewer than `LAUNCH_COHORT_ALLOWANCE` clients have been served, `PAID_COHORT` after — **and only if `PAID_COHORT_ASSIGNMENT_ENABLED` is open.** ⚠️ **Both inputs changed on 29 Aug 2026 and the quoted policy is now history**: the allowance is **`0`** and the flag is **open**, so every new lead gets `PAID_COHORT` at any served count. The "first 20" was never reached — the offer was withdrawn at one client served. `cohortForServedCount(clientsServed, paidCohortOpen)` takes the gate as an argument rather than reading the module, so the threshold arithmetic stays asserted in both states while the real flag is shut (the same reason `evaluateSecondCheck` takes its thresholds in); `resolveCohortForLead` is the one door that supplies the real flag, and it `console.warn`s each time it holds someone back past the allowance, because nothing else watches the ledger. ⚠️ **Both names were renamed from `FREE_COHORT` / `FREE_CLIENT_ALLOWANCE` on 19 Aug 2026** — the old ones became lies about money code once the cohort was priced at £10. The **string values are unchanged** and must stay (`"first-20"` is persisted in `leads.cohort` on 28 live rows and on `payments`; changing it would orphan every existing lead into an unrecognised, unchargeable cohort). So this function now decides **which of two prices** a lead gets, not free-versus-paid. **"Served" = distinct `lead_id` in `return_authorizations`** — the moment a return is authorised and handed over, which is also Rich's charge trigger. `leads.status` is **unusable** for this: every production row still reads `'new'`, including the one client already served. **Write-once:** once a lead has a cohort it is never re-decided, or a customer's price would change because *other* clients were served after they signed up. The write is conditional in SQL (`.is("cohort", null)`), so concurrent requests cannot land two answers. **Fails closed:** an unavailable count returns `null`, which `isBillingEligible` refuses — so an outage cannot charge anyone, and in particular cannot bill a launch customer the £99 band by defaulting to the wrong cohort. ⚠️ Known undercount: `return_authorizations` postdates the first Facebook client, so he is not in the ledger; the effect is one extra £10 place, never a wrongful £99.
- **The charged amount comes from the payment row, never from config.** `createMandate` resolves the fee once from the claim and persists `amountPence`; `chargeFilingFee` charges **that stored value** and fails when it is missing. Re-deriving it at charge time would charge something other than what the subbie authorised, and would silently re-price already-signed mandates whenever the config changed. The setup-intent route returns the resolved `amountPence` so `CardMandateForm` displays the figure it is actually authorising. `claimPence` is **required** on the route and the component — a missing claim is a 400, never a default price.
- **Two-step flow.** Mandate: [lib/billing/mandate.ts](lib/billing/mandate.ts) `createMandate()` takes a required `leadId` and `claimPence`, resolves the cohort from the lead and the fee from the claim, persists both, creates a Stripe Customer + SetupIntent (`usage: off_session`, `allow_redirects: "never"`) and returns `{ clientSecret, customerId, paymentId, publishableKey, amountPence }`. Charge: [lib/billing/charge.ts](lib/billing/charge.ts) `chargeFilingFee()` creates an off-session, `confirm: true` PaymentIntent with a **stable idempotency key** (`filing-fee-<paymentId>`), returns `{ status, paymentIntentId }`, and **never throws on a declined card** (returns `failed`). Both are double-gated by `isBillingEligible`. Since 21 Aug 2026 `chargeFilingFee` also **refuses a record already at `succeeded` or `charge_pending`** — money that exists or is in flight blocks another attempt, while `failed` stays open because a declined card is a legitimate retry. That guard is deliberately independent of the one-authorisation check on the authorise route: the route reads `return_authorizations`, whose store cannot tell "no row" from "read failed" and therefore fails **open** during an outage, and the money must not depend on a second table being readable. The idempotency key already bounded the damage — Stripe dedupes a replay of `filing-fee-<paymentId>` — but **only for 24 hours**, after which the key is no longer cached and a second call would create a genuinely new charge.
  - **Token code and receipt.** When `AUTHORIZE_CODE_REQUIRED` is true, the token branch verifies the one-time SMS code before the outstanding-question check, snapshot, and charge; the session branch is unchanged. The flag defaults closed until [the enablement runbook](../../docs/authorise-code-enablement.md) proves UK SMS delivery. After any successful authorisation, the shared path attempts an SMS receipt for both ownership doors. Receipt delivery is best-effort and cannot change or roll back the recorded authorisation.
  - **One Stripe Customer per PERSON since 21 Aug 2026.** `createMandate` requires a `profileId` and calls `PaymentStore.customerForProfile` first, reusing that person's existing `stripe_customer_id` rather than minting one per mandate — `payments.stripe_customer_id` is per row, so a second lead or a post-decline retry used to create a duplicate Customer for the same human. Keyed on the profile, not the lead, because adoption is by verified email and one person legitimately owns several leads across tax years. `customerForProfile` **fails toward null** (mint a new Customer) even on a read error: a duplicate Customer is untidy, a customer who cannot pay is not. `createCustomerAndSetupIntent` was split into `createCustomer` + `createSetupIntentForCustomer` so the reuse path is not calling a function that promises a Customer it is not creating; the load-bearing `allow_redirects: "never"` assertion moved to the latter. Two narrowings that reuse introduces, worth recording where money code is read: a reused Customer's `metadata` is written once at mint time and never refreshed, so `Customer.metadata.leadId` is a FIRST-lead-only back-pointer and `metadata.cohort` freezes at the first cohort. No money risk — the charge reads cohort and amount from the `payments` row, never from Stripe metadata, and the SetupIntent and PaymentIntent both carry the current `leadId`. And reusing a stored `cus_…` couples the database to one Stripe account. If that Customer is deleted, or `STRIPE_SECRET_KEY` is repointed at a different account against the same database, `setupIntents.create` throws and EVERY retry repeats it, because the stale row is still the newest one `customerForProfile` finds. Before this change each mandate minted a fresh Customer and would simply work. Exposure is nil today (one live `payments` row, `profile_id` NULL until the backfill), but this is the known cause if a returning customer ever cannot start a mandate.
- **Where the Stripe calls actually live** — [lib/billing/stripe-transport.ts](lib/billing/stripe-transport.ts): `createCustomer`, `createSetupIntentForCustomer`, `resolveSetupIntentPaymentMethod`, `createOffSessionPaymentIntent`. Deliberately **not** `server-only` and **not** gated, because `isBillingEligible` sits on the first line of `createMandate`/`chargeFilingFee`, so the real Stripe path is reachable only through those two gated callers. ⚠️ The older version of this sentence rested on `BILLING_ENABLED` being false "— which it must stay"; it is **`true`** since 13 Aug 2026, so the ungated transport is now covered by the cohort check alone, and adding an ungated caller here would bypass the last gate rather than a redundant one. Safe because the Stripe client arrives as an **argument**: this module never calls `getStripe()`, so it never reads the secret. Same split, for the same reason, as [lib/bank-feed/plaid-transport.ts](../../lib/bank-feed/plaid-transport.ts) vs its gated `provider.ts`. The gate, every `PaymentStore` write, and the `StripeCardError` → `failed` mapping stay with the callers — **do not migrate them here**. `statement_descriptor_suffix` is applied inside the transport so no caller can omit it.
- **Proven against a real sandbox** — `npm run probe:stripe` ([scripts/stripe-test-probe.mts](../../scripts/stripe-test-probe.mts)) runs mandate → confirm → resolve method → off-session charge → **idempotent replay** → decline, against the **Quibo sandbox** (`acct_1U3Y6nAjf7bFK8Y0`, a *separate* account from live Allen Living). Green 2026-08-11. It refuses any key that is not `sk_test_` and asserts `livemode === false`. What it **cannot** prove is the statement descriptor a real customer sees: the sandbox's account descriptor is `QUIBO` (composed: `QUIBO* QUIBO`) while live reads `MOVE37`, so the `MOVE37 QUIBO` disclosure is only verifiable against the live account.
  - **`allow_redirects: "never"` on the SetupIntent is load-bearing.** Stripe's default (`"always"`) offers redirect-based methods (Klarna, Bancontact, Revolut Pay…); confirming one demands a `return_url` that `CardMandateForm` does not pass, so the mandate fails outright — and a redirect method could not be charged off-session later, which is the whole premise. The probe found this; a unit test now pins it.
- **Persistence** — [lib/billing/store.ts](lib/billing/store.ts) `PaymentStore` (Supabase + in-memory stub, chosen by `getPaymentStore()`), writing the `payments` table via the service-role client (explicit column inserts; RLS on, no policies; anon/authenticated grants revoked). **Stores only Stripe id references — never card data.** Client: [lib/stripe/server.ts](lib/stripe/server.ts) `getStripe()` (fetch HTTP client for Workers; `null` when unconfigured). Keys in [lib/env.ts](lib/env.ts): `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` (secrets) + `STRIPE_PUBLISHABLE_KEY` (non-secret).
- **Routes** — `POST /api/billing/setup-intent` (mandate) and `POST /api/stripe/webhook` (signature-verified with `constructEventAsync` + SubtleCrypto — required on Workers; handles `payment_intent.succeeded` / `.payment_failed`).
  - ⚠️ **BOTH billing routes were UNAUTHENTICATED until 21 Aug 2026**, and the cohort gate was doing all the work. `setup-intent` took `leadId` from the body with no session at all, so anyone holding a lead id — and they travel in `?case=` URLs, so they are not secret — could mint a Stripe Customer + SetupIntent + `payments` row against someone else's case; attaching their own card then flipped that lead's server-side `needsCard` to false, so the real customer reached the authorise step with a mandate they had never seen. `charge` took a `paymentId` and charged the saved card, also with no session: a v4 UUID is not brute-forceable so it was never trivially exploitable, but it let a fee be taken **outside** the authorise flow, and a charge with no authorisation behind it is the one thing this design says must not happen.
  - **Now:** `setup-intent` reads `getCurrentProfile()` and re-derives ownership through `findAdoptableCases` (404, not 403, for a lead the session does not own — the authorise route's answer, for the same reason). `charge` was briefly put behind `requireAdminApi()` as the reversible holding position, then **deleted outright** once that was confirmed — see the MOUNTED bullet below.
  - **`email` is GONE from the setup-intent contract** — not validated, not accepted. It now comes from the magic-link-verified `profile.email`, so the address on a Stripe Customer is one we proved the customer controls. Before, it was whatever the client typed; and because `AuthorizationFlow` never passed the `CardMandateForm` prop, nothing typed one at all and **every live Stripe Customer was created anonymous**. The prop is removed too, so there is no client-supplied identity path left. Same rule as `cohort`, `campaign` and `consentMethod`.
- **The payment trigger was made explicit on 2 Oct 2026.** The charge fires in `app/api/dashboard/authorize/route.ts` after the customer confirms the priced payment action. Both Form paths validate the frozen guide before charging, and successful payment unlocks it. The mandate, Terms §3 and intake copy describe the same trigger.
- ⚠️ **PAYMENT IS NO LONGER BEHIND THE SESSION-GATED DASHBOARD (Stage 4, 16 Sep 2026).** `CardMandateForm` has **two** mounters: `AuthorizationFlow` on `/dashboard/questions`, and [components/upload/ReturnCloseBody.tsx](../../components/upload/ReturnCloseBody.tsx) on `/upload/[token]/return`, reached on the upload link with no sign-in anywhere. Both `POST /api/billing/setup-intent` and `POST /api/dashboard/authorize` take the shared `CaseOwnership` discriminant; on the token branch the lead is resolved from the token server-side and `body.leadId` is never read. So the reach argument in the NextStepsPanel paragraphs above — "the payment rail sits behind /dashboard and was never reached" — describes the problem Stage 4 removed, not the current shape.
- ⛔ **THE FEE BAND USED TO COME FROM THE REQUEST BODY, AND FIXING IT DOES NOT REPRICE A SAVED MANDATE.** Until 16 Sep 2026 `POST /api/billing/setup-intent` validated `claimPence` only as a non-negative integer and passed it to `createMandate`, so a caller posting `0` was priced at £49 on a £5,000 refund that owes £99. It is now derived server-side from the case's own figure via `loadCaseFigure` and the body value decides nothing. ⚠️ **Going forward only:** `chargeFilingFee` bills the stored `payments.amount_pence` by design (see the bullet below), so any mandate already saved at the wrong band still charges that band. **A live `payments` re-count is owed** — any row at `mandate_saved`, `charge_pending` or `succeeded` whose `amount_pence` disagrees with `bandedFeePence` over that lead's real figure. ⛔ Re-count against quibo-live per [docs/stripe-go-live.md](../../docs/stripe-go-live.md) §8; never quote a census from this file.
- **MOUNTED as of 12 Aug 2026.** [CardMandateForm](components/billing/CardMandateForm.tsx) renders inside [AuthorizationFlow](../../components/dashboard/AuthorizationFlow.tsx), immediately **before** the authorise step — the charge happens when the customer authorises, so the mandate must exist by then, and the summary's authorise button does not appear until a card is saved. `needsCard` is decided **server-side** in [app/dashboard/questions/page.tsx](../../app/dashboard/questions/page.tsx) (billing enabled AND a **priced** cohort AND no existing mandate) — so since 19 Aug 2026 this is where a `first-20` customer is first asked for a card, and the no-card screen is now for billing-off environments and unpriced (NULL) cohorts rather than for the launch cohort. The charge itself is in [app/api/dashboard/authorize/route.ts](../../app/api/dashboard/authorize/route.ts), **after** `saveAuthorization` succeeds and never conditional on it — a declined card must not lose an authorisation the customer has given. It finds the payment via `latestMandateForLead(leadId)`; a client-supplied `paymentId` would let one customer charge another's card. Authorising is also the event that counts a served client, so who was charged and who counted can never disagree. ⚠️ **One authorisation per lead, enforced since 21 Aug 2026** — the route 409s `already_authorised` before recompute when `latestForLead` returns a row, and the page passes `alreadyAuthorized` so a reload renders the recorded state instead of the button. Found on production the same day: the "done" state lived only in `AuthorizationFlow`'s `useState`, so reloading `/dashboard/questions` re-offered the authorise button with nothing saying the customer had already authorised and paid, and pressing it wrote a second **append-only** `return_authorizations` row every time. The duplicate ROW was immediate and unbounded; the duplicate CHARGE was held off for 24 hours by the idempotency key and possible after it. ⛔ **`POST /api/billing/charge` NO LONGER EXISTS** — deleted 21 Aug 2026. It was unauthenticated and it charged a saved card from a bare `paymentId`, which made it the only surface where a fee could be taken with **no authorisation behind it** — the one thing this design says must not happen. It was briefly staff-gated first, as the reversible holding position, then removed once that was confirmed: guarding a surface leaves it, removing it ends the question. Nothing in the journey ever called it. `chargeFilingFee` is unaffected and is still what the authorise route calls on payment confirmation. There is therefore **no HTTP surface for an ops retry** after a decline; if one is ever wanted it belongs as an admin action scoped to a lead and resolved server-side, never a route that takes a `paymentId` and charges it.

## Pricing history and the live cohort census — full narrative

> Moved out of [CLAUDE.md](../../CLAUDE.md) on 7 Sep 2026 (it was 2× the memory-file size warning).
> CLAUDE.md keeps the current prices, the flag traps and the do-not-restore warnings; the decision
> history and the successive census readings live here. The census figures below are point-in-time
> and contradict each other by design — **re-count against the live project, per docs/stripe-go-live.md §8.**

A **one-off fee** charged when the customer confirms payment, via a saved-card mandate. Live keys are wired on
production and **`BILLING_ENABLED` is `true`** ([config/billing.ts](config/billing.ts), 13 Aug 2026). The fee
lives in config, **never in Supabase**; only Stripe id references are persisted, never card data. The mandate
form **is mounted** (dashboard authorisation step, 12 Aug 2026) and the charge fires **at final confirmation** — when
the customer authorises their figure.

⛔ **"First-20 stays free" IS NO LONGER TRUE — corrected 19 Aug 2026, and it is the claim most likely to be
repeated from memory.** Rich priced that cohort at **£10** on 12 Aug 2026 ("We give them the discount as long
as they do us video review"), so there are now **two prices and both cohorts are chargeable**:

| Cohort | Price | Where it comes from |
| --- | --- | --- |
| `first-20` (`LAUNCH_COHORT`) | **£10** flat, whatever the claim | `INTRODUCTORY_FEE_AMOUNT`, in exchange for a video review (**not enforced** — it happens after the charge, so no gate and no clawback) |
| `test-2` (`PAID_COHORT`) | **£49** under a £999 claim, **£99** at or over | `bandedFeePence` — the figures published on `/` and `/terms` |

**Those two were INVERTED in code until this fix**, and both halves read as deliberate: `feeToChargePence`
returned £10 for *every* cohort and discarded the band it had just computed, while `isBillingEligible` admitted
`PAID_COHORT` **alone**. So the group Rich agreed should pay £10 could not be charged at all, and the group
whose £49/£99 is published would have been charged £10. Nobody was ever charged either figure (`payments` was
0 rows on quibo-live), so there was nothing to unwind — **do not "restore" either half**.

⛔ **AND THE £10 IS NOW CLOSED TOO — 29 Aug 2026. A NEW LEAD PAYS THE BANDS.** Rich ended the launch price in
the Gmail thread **"Update"** (he put £10-vs-£50 to Gabriel and floated a half-price-off-£99 discount; Gabriel's
reply ended the £10, skipped the discount, and kept the published £49/£99 — Rich commented inline on the rest of
that email and **not** on pricing, so it is decided, not pending). The table above still describes both prices
correctly; what changed is **which cohort a new lead is assigned**, and therefore that `test-2` — not
`first-20` — is the row that applies to anyone arriving today.

**It took TWO lines, and each alone is a trap:**

- `LAUNCH_COHORT_ALLOWANCE` 20 → **`0`** — no launch places remain. An offer *withdrawn*, not a count that ran
  out: **one** client had ever been served.
- `PAID_COHORT_ASSIGNMENT_ENABLED` → **`true`**. Alone it does nothing, because `cohortForServedCount` also
  needs `served >= LAUNCH_COHORT_ALLOWANCE`, which failed at 1 of 20.
- ⚠️ **`INTRODUCTORY_PRICING_ACTIVE` STAYS `true` — it is NOT the way to end the £10.** It governs whether
  `LAUNCH_COHORT` is chargeable *at all*, so flipping it makes that cohort **free**, not banded. Deliberate:
  ending the introductory phase must never silently charge a testimonial customer full price.
- ⚠️ **To reopen the launch offer, raise the allowance too.** Reverting `PAID_COHORT_ASSIGNMENT_ENABLED` alone
  puts every new lead back on `first-20` and reintroduces the £10 by the back door.

**Nobody was repriced, and the live check inverted an assumption worth keeping.** All three uncohorted/launch
rows on quibo-live were Gabriel's own rehearsals (`gabriel+subcontractor3-4@move37.fun`, "John Doe" / "Jane
Doe", 28 Aug), including the one holding a saved £10 mandate — so **no real customer had ever been assigned a
cohort or charged**, and write-once protected nobody because there was nobody to protect. Census at the close:
28 `first-20-free` + 5 `internal` + 2 NULL + 1 `first-20`; `payments` two £10 rows, both rehearsals. ✅ **The
three 28 Aug rows were relabelled `internal` on 1 Sep 2026** (docs/stripe-go-live.md §8 — a hand-run write,
since `supabase-live` is read-only), so the census now reads **28 `first-20-free` + 8 `internal` = 36, with
0 `first-20`, 0 `test-2` and nothing NULL**: every live lead sits in an unchargeable cohort, and no row can be
assigned a price on first use. `test-2` goes to 1 with the first real lead after this ships.
⚠️ **`payments` is no longer 0 rows on quibo-live** (2, both rehearsals), so do not repeat that line from the
paragraph below. **Re-count rather than trusting this one** — same §8.

**The surface that had to move with it:** [components/upload/NextStepsPanel.tsx](components/upload/NextStepsPanel.tsx)
read the £10 from config unconditionally — its own header comment said *"never mention the £49/£99 bands here"*.
Shipping the config change alone would have quoted £10 to a subbie then charged £49 or £99. It now names both
bands and the inclusive £999 boundary, from config.

⛔ **THIS PARAGRAPH SAID "the only page naming a price" AND THAT WAS NEVER TRUE.** Corrected 16 Sep 2026 by
grepping the fee constants. **Four** customer-facing surfaces publish the price list and all four move together
with any pricing change: `NextStepsPanel` (from config), [app/terms/page.tsx](../../app/terms/page.tsx) §2,
[app/page.tsx](../../app/page.tsx)'s FAQ answer, and [components/TrustStrip.tsx](../../components/TrustStrip.tsx)'s
"Fixed fee from £49". ⚠️ **Only the first reads config — the other three are hard-coded literals**, so the config
change this paragraph describes moved exactly one of the four, and a future one would move the same one.
⚠️ **The close (`/upload/[token]/return`, `CardMandateForm`, `AuthorizationFlow`) is NOT on that list**: it shows
this customer's own stored `payments.amount_pence` through `feeToShowPence`, which has no access to the claim and
therefore cannot re-derive a band. It needs no edit when a price changes, and deliberately does not reprice a
mandate already saved.

**What used to stop a charge, kept because the reasoning is still load-bearing.** Pricing the launch cohort made
money movable; `PAID_COHORT_ASSIGNMENT_ENABLED` (#335) stopped the bands being handed out on a row count. Both
sides of that are now spent — the flag is open and the cohort it used to protect is closed — but:

- What still refuses a charge: `isBillingEligible` rejecting unpriced cohorts (NULL, `INTERNAL_COHORT`,
  `LEGACY_FREE_COHORT`), and the absence of a saved mandate. ⚠️ **NOT the 28 July leads** — moved to
  `first-20-free` on 19 Aug 2026 and unchargeable. The exposure is the NEXT NEW lead, which now saves a card at
  **£49 or £99**, not £10 — which is why `config/subprocessors.ts` flipped Stripe to `active` ahead of it.
- Why the promotion was a flag and not a counter, and why that argument no longer decides anything: the served
  count is an **interpretation** with a known undercount, **nothing watches** the 20th authorisation, and the
  money-back wording is still **not built**. None of those were resolved — the pricing decision took the
  promotion out of the counter's hands entirely. The money-back gap in particular is **still open**.

Two older "nothing can be charged yet" reasons have **lapsed** — verify before repeating either.
`CUSTOMER_DASHBOARD_ENABLED` is **`"true"` in both wrangler environments** ([wrangler.jsonc](wrangler.jsonc):104
production, :303 preview) and on `main`, so `/dashboard` renders and the mandate form with it; `leads.cohort`
**and** `return_authorizations` **both exist on quibo-live** (the 12 Aug migrations landed with release #305 on
14 Aug, so the "develop→main has never merged" premise those notes rest on is itself stale). `payments` was 0
rows at 18 Aug 2026.

✅ **The 3 formerly NULL-cohort live leads were internal, not customers, and the backfill labelling them was
APPLIED on 19 Aug 2026.** Two are Aaron (`aaron@ablm.co.uk`, the accountant) and one is Gabriel, all
`plumber-tax-calculator` on 31 Jul 2026 within three and a half minutes, no documents, no follow-through; they
were NULL because the `leads_cohort` backfill keyed on the Meta import campaign. They now carry
`INTERNAL_COHORT` (`"internal"`), which is unchargeable because `isBillingEligible` enumerates the priced
cohorts and this is not one. **The live census is 28 `first-20` + 3 `internal`, nothing NULL** (verified after
the write; the 28 Meta rows were untouched then, and have since moved to `first-20-free` — see below).
**Since risen to 5 `internal` (33 rows total)** — PR #397 relabelled two more rehearsal leads `internal`; this
paragraph's 3 is a point-in-time count from the 19 Aug write, not the current one. This landed with hours to spare rather than by luck: NULL was
**not a resting state** — `resolveCohortForLead` assigns a cohort to any lead lacking one, and #336 then made
that cohort the **£10 launch cohort**, so an unlabelled staff row re-entering the flow would have been asked to
save a card and charged £10. Run by hand in the Supabase SQL editor, not as a migration, because `supabase-live`
is `--read-only` — so it exists in no migration history and [docs/stripe-go-live.md](docs/stripe-go-live.md) §8
is the only record. **Re-count rather than trusting this paragraph** — same §8.

⚠️ **HISTORY — read the £10-closure block above first; the "chargeable today" claim below is SPENT.** This
paragraph explains why `first-20` and `first-20-free` are separate strings, which is still true and still
load-bearing. What is no longer true is its conclusion that a new lead is assigned `first-20` at £10: since
29 Aug 2026 a new lead is assigned `test-2` at £49/£99. Keep it for the split's reasoning, not for the census
or the price.

⚠️ **THREE COHORTS NOW, AND ONLY ONE IS CHARGEABLE TODAY.** #336 priced `first-20` at £10 while
`resolveCohortForLead` hands that same cohort to **every new lead** (served count 0), so one string briefly
meant both "acquired in July under a launch offer we cannot reconstruct" and "new lead who pays £10". The 28
July Meta leads are therefore split out into **`LEGACY_FREE_COHORT` (`"first-20-free"`)**, never chargeable,
leaving `first-20` as the £10 cohort for new leads. Charging a new lead £10 is uncontroversial — nobody promised
them a free check; charging the July 28 might be charging on a promise we made and **cannot produce**
(`lead_import_batches.consent_statement` is NULL, source `not_captured`, and its note says the wording shown to
them is not recoverable). The split makes that unanswerable question moot rather than betting a charge on it.
Gabriel, 19 Aug 2026: those 28 are a month old with 0 authorisations and will "probably never reply" — the leads
that matter are the new ones. It does **not** touch `LAUNCH_COHORT_ALLOWANCE`, which counts authorised returns,
not cohort rows. ✅ **DONE — code and rows both**, the latter hand-run on quibo-live on 19 Aug 2026 and
verified: **28 `first-20-free` + 3 `internal`, with 0 `first-20` and 0 NULL**. That last reading holds only
until the first new lead arrives, which will be assigned `first-20` and IS chargeable at £10 — intended, not
drift. The `internal` count has since moved too, but for a different reason than drift: PR #397 relabelled
two more rehearsal leads `internal`, so the census is now **28 `first-20-free` + 5 `internal` = 33**. Like the `internal` backfill, it was a hand-run statement rather than a migration, so
[docs/stripe-go-live.md](docs/stripe-go-live.md) §8 is the only record. Re-count rather than trusting this
paragraph — same §8.

## Paid Form download (calculator-flow, October 2026)

The Form mounts all four original `DeclarationGate` statements, unchecked, before any payment controls (including replacement cards). Only a successful declaration save unlocks payment in that visit. Setup-intent, authorization and retry routes independently require complete stored evidence for the resolved lead and current declaration version. Stripe.js uses the `pure` entry point so importing the Form does not load Stripe before consent. Paid downloads and pending-payment status remain accessible without repeating a declaration.

New mandates persist exactly `QUIBO_FEE_AMOUNT` (£99), including eligible launch cohorts. Historical successful purchases remain entitled at their original stored price; an old unpaid price needs a replacement £99 mandate. The legacy band helpers remain for historical consumers and do not price new Form mandates.

The case-owned online guide requires a confirmed stored payment. A free/unpriced cohort never unlocks it. Authorization and retry validate the frozen guide before charging; neither generates or recovers a PDF.

`claim_filing_fee_charge` reserves the lead's purchase atomically under a PostgreSQL advisory transaction lock before contacting Stripe. Apply migration `20261006190000` before deploying the charge code. If the RPC is absent or fails, charging stays closed. An older pending/successful payment blocks a different replacement card. Unknown Stripe responses retain the reservation; only the same payment/idempotency key may resume, within 23 hours of the reservation (inside Stripe's retention window). Older unresolved reservations need Stripe reconciliation rather than an automatic new charge. Signed webhooks can bind a lost intent ID only when payment metadata, lead, customer, amount and currency all match the reserved mandate. Success cannot be downgraded by a delayed failure event.

- **Requiring `mandate_saved` before reconciling a completed SetupIntent, or choosing a setup by insertion time alone** — inline Stripe confirmation does not update our database and concurrent development requests can insert an unused setup after the completed one. Carry the card form's payment-record selector through authorize/retry, verify it belongs to the server-resolved lead, and persist it only after Stripe reports `succeeded` with matching customer and lead metadata. Preserve existing charge reservations and the consent gate. Incident: [corrections log](../../docs/corrections-log.md).

- **Verifying a payment binding with the same GET before and after a PATCH in a Server Component** — Next memoises the pre-write result within that render. **Do instead:** opt mutable verification reads out with an explicit abort signal; cover the real Supabase read/write/read sequence under render memoisation. The purchase bootstrap has the same requirement.

## Card-only payment entry

The SetupIntent uses `allowed_payment_method_types: ["card"]` on Endive.
Do not combine that allow-list with `automatic_payment_methods`: Stripe rejects
that request. `CardMandateForm` opens the card accordion and suppresses wallets.
The sandbox probe verifies the real request and saved-card charge path.
