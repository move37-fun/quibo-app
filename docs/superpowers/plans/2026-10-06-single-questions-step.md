# One Questions Step Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Put all customer questions in Questions and make merchant selection match the saved tax calculation.

**Architecture:** Retain the shared `deriveReviewSurface` for token and dashboard. Add one case-level answer for staying away; keep van answers in the existing vehicle model. Use existing per-line dispositions and merchant confirmations for payment selection. Keep AI Review read-only.

**Tech Stack:** Next.js 16, React 19, TypeScript, Vitest, shadcn/Base UI.

**Spec:** `docs/superpowers/specs/2026-10-06-single-questions-step-design.md`

## Global Constraints

- Both Questions routes must share controls and calculation behavior.
- Tax claims must be derived from saved answers and line dispositions, never component state alone.
- Customer copy must avoid em dashes; semantic design tokens and shadcn components are required.

## Review Focus

- A returning no-van customer still sees motor merchants and can correct their category.
- A no-stay answer removes travel and food claims even after older saved line ticks.
- An unticked van finance payment contributes zero despite the old finance default.
- A partial merchant selection survives a reload and never claims unticked rows.
- Zero van work use is saved as no van, while phone zero remains valid.

---

### Task 1: Make AI Review read-only and move van setup

**Files:** `app/upload/[token]/review/page.tsx`, `app/upload/[token]/questions/page.tsx`, `app/dashboard/questions/page.tsx`, `components/upload/VanSetup.tsx`, matching page tests.

- [x] Write failing page tests for van controls on Questions and none on AI Review.
- [x] Run focused tests and observe the expected failures.
- [x] Move the existing van setup to shared Questions presentation and remove the old route gate.
- [x] Run focused tests and confirm the new route behavior.

### Task 2: Persist stay-away answer and enforce gates

**Files:** `lib/live-questions/types.ts`, `app/api/dashboard/answers/route.ts`, `lib/live-questions/apply.ts`, `lib/expense-form/review-groups.ts`, focused tests.

- [x] Write failing tests for stored yes/no and exclusion of travel/food on no.
- [x] Run tests and observe expected failures.
- [x] Implement validation, storage, claim gate and excluded presentation.
- [x] Run focused tests and confirm results.

### Task 3: Implement merchant selection rules

**Files:** `components/dashboard/ExpenseCardView.tsx`, `PaymentSelection.tsx`, `PaymentInclusion.tsx`, `MerchantPaymentDisclosure.tsx`, `lib/expense-form/fields.ts`, relevant tests.

- [x] Write failing tests for default-off van rows, merchant choice transitions, and phone-only percentage.
- [x] Run tests and observe expected failures.
- [x] Implement shared selection behavior using merchant confirmations and per-line dispositions.
- [x] Run focused tests and confirm results.

### Task 4: Page layout and complete verification

**Files:** `components/dashboard/ExpenseFormPage.tsx`, relevant tests, documentation.

- [x] Write failing tests for travel/food reveal, overnight alert, and standalone home card.
- [x] Run tests and observe expected failures.
- [x] Implement the final shared Questions layout.
- [x] Run `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`, and inspect the token Questions page in a browser.
