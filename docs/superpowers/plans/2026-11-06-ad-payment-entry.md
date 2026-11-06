# Ad Payment Entry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver Facebook and Google £49/£149 upfront ad journeys with on-page Stripe payment, a payment-only Facebook link, a £49 document journey without a second charge, and a £149 guided thank-you page, while retaining the £99 pay-at-the-end offer.

**Architecture:** The authenticated n8n intake writes a validated offer cohort and returns a payment-only token for new Facebook offers. Google starts a durable pending Checkout Session without a lead; verified payment creates the lead and account. A shared lead-level entitlement blocks all case surfaces until payment, while Stripe webhook and return-page completion share an idempotent fulfillment function.

**Tech Stack:** Next.js 16 App Router, React 19, Stripe Node/React SDKs, Supabase, TypeScript, Vitest, Biome, Microsoft Edge.

**Spec:** `docs/superpowers/specs/2026-11-06-ad-payment-entry-design.md`

## Global Constraints

- £99 remains a separate pay-at-the-end offer; the unshipped £99 upfront prototype is superseded.
- £49 and £149 prices are server-owned, one-off GBP amounts.
- Facebook's `offer` comes from the authenticated n8n body; absent means legacy pay-at-end, unknown fails before insertion.
- Facebook uses a payment-only token; Google starts without a token.
- Google lead/account creation follows verified payment and uses contact details collected in Stripe.
- No case route or API accepts an unpaid offer, a payment-only token as an upload token, or an email alone as proof.
- Keep staging/local test-key only until customer terms are approved; do not deploy to staging before local review.
- User-facing copy is direct UK English, with no em dash or invented refund result.

## Review Focus

- n8n retry of the same `leadgenId` must neither mint a second link nor resend WhatsApp; Task 2 pins this.
- Existing email on a distinct Facebook or Google case must not expose the older case; Tasks 2 and 5 pin this.
- Paid completion arriving before or after Stripe webhook must yield one purchase and one upload token; Task 6 pins this.
- Unpaid access through direct token URL, dashboard, file-read and write APIs must fail closed; Task 3 pins this.
- Expired payment link after purchase must not grant access; Task 1 pins this.

---

## File map

- `lib/marketing/ad-offer.ts` owns the two new upfront offers and separate pay-at-end marker; landing page components use it for prices and paths.
- A new Supabase migration and `lib/billing/ad-payment-link.ts` own hashed payment-only tokens and pending Google checkout records.
- `lib/billing/ad-access.ts` owns the lead-level paid predicate; route wrappers and shared case ownership resolution call it.
- `lib/lead-form/intake.ts` and `app/api/leads/from-lead-form/route.ts` own authenticated n8n offer selection and WhatsApp destination.
- `app/api/ad-checkout/start/route.ts`, the ad page components and checkout components own embedded Stripe sessions; the server fixes offer/price and prefill.
- `lib/billing/complete-ad-checkout.ts` and `app/api/stripe/webhook/route.ts` own idempotent paid fulfillment and recovery.
- `app/cis-refund-guided/thank-you/page.tsx` and `components/upload/BankStatementExportHelp.tsx` provide the guided outcome and existing bank links.

### Task 1: Offer and payment-token contract

**Files:** Modify `lib/marketing/ad-offer.ts`; create `lib/billing/ad-payment-link.ts`, its test, and a timestamped `supabase/migrations/*ad_payment_links.sql`.

**Interfaces:** Produce `AdOffer = "upfront_49" | "guided_149"`; `AD_OFFER` maps to `{ amountPence: 4900 | 14900, cohort, path }`. Produce `createAdPaymentLink(leadId, offer): Promise<{token, url} | null>`, `resolveAdPaymentLink(token): Promise<{leadId, offer} | null>`, and `createPendingGoogleCheckout(offer, consentEvidence): Promise<{id} | null>`. Store token hash, never plaintext; enforce unique lead/offer and pending Checkout identifiers. A second creation attempt does not insert another row or expose the original token. Expired/revoked tokens resolve null.

- [ ] Write tests for offer prices, token uniqueness/hash, expiry, revocation and duplicate lead/offer refusal.
- [ ] Run `npx vitest run lib/billing/ad-payment-link.test.ts` and confirm failure.
- [ ] Implement the migration and store, then rerun the focused tests to pass.
- [ ] Commit only Task 1 files.

### Task 2: Facebook intake and WhatsApp destination

**Files:** Modify `app/api/leads/from-lead-form/route.ts`, `lib/lead-form/intake.ts` and their tests.

**Interfaces:** Consume `AdOffer` and `createAdPaymentLink`. Accept body `offer?: "upfront_49" | "guided_149"`; omit for legacy. Set a write-once ad cohort on the new lead. Audit the payment URL before handing it to the existing `sendIntakeLink`; return the same URL to n8n. Keep old estimate/upload link and dedupe behavior when absent.

- [ ] Write failing route/intake tests for each offer, missing/unknown offer, distinct same-email lead, repeated `leadgenId`, audit failure and WhatsApp URL.
- [ ] Run the two focused test files and confirm failure.
- [ ] Implement the new branch without changing legacy behavior; rerun focused tests to pass.
- [ ] Commit only Task 2 files.

### Task 3: Paid entitlement across case surfaces

**Files:** Create `lib/billing/ad-access.ts` and tests; modify `lib/upload/resolve-case-request.ts`, token route pages under `app/upload/[token]/`, signed-in `app/dashboard/` pages, and direct case APIs under `app/api/upload/`, `app/api/cis-documents/`, `app/api/bank-statements/`, `app/api/dashboard/` that do not use the shared resolver.

**Interfaces:** Produce `requireAdPurchase(leadId): Promise<"allowed" | "payment_required" | "unavailable">`. Only the two new upfront cohorts require a verified successful payment. Unpaid upload-token page views show a locked state directing the buyer to the WhatsApp payment link, while API writes/reads reject; the server cannot reconstruct a payment-only token from its stored hash. Database failure rejects. Legacy cohorts return `allowed`.

- [ ] Write failing tests for direct Documents, Questions, return, dashboard, file-read and upload writes with unpaid, paid and legacy leads, including database failure.
- [ ] Run those focused tests and confirm failure.
- [ ] Add the predicate at each entry boundary; rerun focused tests to pass.
- [ ] Commit only Task 3 files.

### Task 4: On-page Stripe payment for Facebook and Google

**Files:** Modify `app/api/ad-checkout/start/route.ts`, `components/site/AdCheckoutPage.tsx`, `components/site/AdCheckoutForm.tsx`, `components/site/UpfrontOfferLandingPage.tsx`, both ad page routes; add public £49 route, tokenized offer route and tests. Remove the superseded £99 upfront checkout path while preserving the £99 pay-at-end page.

**Interfaces:** `POST /api/ad-checkout/start` accepts either a valid Facebook payment token or a public Google offer plus Quibo consent, never contact details as case ownership. Returns `{clientSecret, publishableKey}` for a Stripe embedded session; GBP price comes from server offer. Facebook prefill comes from stored lead contact; Google requires Stripe individual name, email and phone collection. Verify the pinned Stripe SDK's prefill behavior in a local test browser; use Stripe's on-page Elements if Embedded Checkout cannot prefill a required field.

- [ ] Write failing tests for the two origins, missing/expired token, mismatched offer, price tampering, origin rejection and no duplicate pending session.
- [ ] Run focused route/component tests and confirm failure.
- [ ] Implement embedded payment and landing-page copy; rerun focused tests to pass.
- [ ] Capture desktop/mobile Edge screenshots and verify payment remains in the current page.
- [ ] Commit only Task 4 files.

### Task 5: Google paid identity and case creation

**Files:** Extend `lib/billing/ad-payment-link.ts` pending record access, `lib/billing/complete-ad-checkout.ts`, `lib/leads/store.ts` where needed, and tests.

**Interfaces:** Consume Stripe `customer_details` only after verifying Session payment status, exact offer/amount/currency and pending reference. Create a fresh lead with consent evidence, source Google and offer cohort; create or reuse the auth account; never attach an existing lead merely by matching email. Return the new lead ID for Task 6 fulfillment.

- [ ] Write failing tests for paid Google first purchase, same-email older case, replay, missing name/email/phone, wrong amount and unpaid Session.
- [ ] Run focused tests and confirm failure.
- [ ] Implement idempotent lead/account creation; rerun focused tests to pass.
- [ ] Commit only Task 5 files.

### Task 6: Paid fulfillment, recovery and final £49 guide

**Files:** Modify `lib/billing/complete-ad-checkout.ts`, `lib/billing/upfront-purchase.ts`, `app/api/stripe/webhook/route.ts`, completion routes, `app/api/dashboard/authorize/route.ts`, `components/case-journey/CaseReturnPage.tsx`, `components/dashboard/AuthorizationFlow.tsx` and relevant tests.

**Interfaces:** Fulfillment records one successful PaymentIntent and returns `{kind:"documents", token}` for £49 or `{kind:"guided_thank_you", leadId}` for £149. Webhook and return page call the same function. £49 binds the existing payment at final authorization and never invokes `chargeFilingFee` or renders a card form. £149 does not enter self-service return close.

- [ ] Write failing tests for both offer outcomes, webhook/return races, repeated paid sessions, no second £49 charge and insufficient payment.
- [ ] Run focused tests and confirm failure.
- [ ] Implement fulfillment and return entitlement; rerun focused tests to pass.
- [ ] Commit only Task 6 files.

### Task 7: Guided thank-you, bank help and end-to-end verification

**Files:** Create `app/cis-refund-guided/thank-you/page.tsx` (or equivalent shared route), component tests and any narrow bank-help export adjustment; update ad copy and metadata.

**Interfaces:** A paid £149 Session or valid paid payment link opens a thank-you page saying Quibo will contact and guide the buyer. It lists bank, credit card and CIS statements and mounts `BankStatementExportHelp` from the Documents step; an unpaid or unrelated visitor cannot view case data.

- [ ] Write failing tests for paid/unpaid thank-you state, statement list and bank-help component reuse.
- [ ] Run focused tests and confirm failure.
- [ ] Implement page and rerun focused tests to pass.
- [ ] Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, and `npm run preview` if Worker behavior changed; require passing exits.
- [ ] Exercise test-mode Facebook and Google journeys in Edge at desktop/mobile, capture visible screenshots, and inspect network/console errors.
- [ ] Commit only Task 7 files, then do a whole-branch review. Leave staging untouched until the user's local review and approved customer terms.
