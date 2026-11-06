# Upfront Offer Copy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Apply the approved £49 and £149 preview copy and show a private-token estimate only when one can be resolved safely.

**Architecture:** The shared landing component owns offer-specific prose and accepts an optional display estimate. A server-only helper resolves a token to a lead and uses the existing monthly-pay projection and `declaredEstimateFrom`. Development-only token routes exercise the helper; existing untokenized previews show generic copy.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, Vitest, Base UI.

**Spec:** `docs/superpowers/specs/2026-11-06-upfront-offer-copy-design.md`

## Global Constraints

- Keep payment disabled and the video placeholder unchanged.
- Do not expose a money figure in a URL or render a positive refund headline for a zero-refund/gated estimate.
- Use British English in prose, American English in identifiers, and no em dashes in customer copy.
- Leave the shared footer untouched pending review before staging.
- Preserve the other session's uncommitted work and do not deploy.

## Review Focus

- Unknown token: 404 rather than revealing whether a lead exists; covered by Task 1 route test.
- Expired token: no estimate or lead data; covered by Task 1 route test.
- Used but unexpired token: estimate still available; covered by Task 1 helper test.
- Missing or malformed monthly pay: generic headline; covered by Task 1 helper and Task 2 component tests.
- No-refund or VAT-gated result: no positive range; covered by Task 1 helper and Task 2 component tests.

---

### Task 1: Private-token estimate handoff

**Files:** Create `lib/estimate/offer-estimate.ts`, `lib/estimate/offer-estimate.test.ts`, and development-only token preview route wrappers under `app/dev/guided-payment-preview/[token]/` and `app/dev/upfront-payment-preview/[token]/`.

**Interfaces:** `loadOfferEstimate(token: string): Promise<{ low: number; high: number } | null>` loads the range; route wrappers accept `params: Promise<{token:string}>` and pass the result to `UpfrontOfferLandingPage`. An unknown token calls `notFound()`. An expired token renders no estimate without leaking data.

- [ ] Write failing tests for valid, used, unknown, expired, missing-pay, no-refund and VAT-gated token cases.
- [ ] Run `npm test -- lib/estimate/offer-estimate.test.ts` and confirm the new tests fail.
- [ ] Implement the helper using `getCisDocumentStore`, `loadDeclaredMonthlyPay` and `declaredEstimateFrom`; implement the development-only route wrappers.
- [ ] Run the focused tests and confirm they pass.

### Task 2: Offer-specific preview copy

**Files:** Modify `components/site/UpfrontOfferLandingPage.tsx`, both untokenized preview page metadata, and add `components/site/UpfrontOfferLandingPage.test.tsx`.

**Interfaces:** `UpfrontOfferLandingPage({ offer, estimate }: { offer: "return-preparation" | "guided"; estimate?: {low:number;high:number} | null })` displays a personal range when supplied, otherwise generic hero copy.

- [ ] Write component tests that pin the requested headings, prices, guarantee, distinct £49/£149 steps, all button labels, generic and personal headlines, and absence of customer-facing “case”.
- [ ] Run the focused component tests and confirm they fail.
- [ ] Apply the two notes to the shared component; keep the video markup unchanged, correct “refind” to “refund”, and update £149 metadata.
- [ ] Run the component tests and confirm they pass.

### Task 3: Verification and handoff

**Files:** No product files beyond fixes found during verification.

- [ ] Run focused tests, `npm run typecheck`, `npm run lint`, and `npm run build`.
- [ ] Verify untokenized previews at desktop and mobile widths in Edge; capture visible screenshots with absolute paths.
- [ ] Verify a tokenized preview with synthetic data if the local data store permits; otherwise report the blocked browser state and rely on focused route tests.
- [ ] Review the final diff against both note files and the approved design. Record the footer and guarantee terms as pre-staging review items.
