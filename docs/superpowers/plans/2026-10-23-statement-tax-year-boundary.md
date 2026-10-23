# Statement Tax-Year Boundary Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep out-of-year CIS figures and bank/card transactions out of the 2025/26 case totals while retaining all uploaded documents as reconciled evidence.

**Architecture:** A pure year-boundary helper supplies inclusive 6 April–5 April bounds. Apply it after statement reconciliation at the two expense-grouping call sites, and to each CIS voucher before review aggregation. Existing merchant classifications remain usable, but line lists and totals are regenerated from the scoped evidence.

**Tech Stack:** TypeScript, Vitest, Next 16, Cloudflare Workers.

**Spec:** `docs/superpowers/specs/2026-10-23-statement-tax-year-boundary.md`

## Global Constraints

- Keep the existing document parse/reconciliation, ledger, prompt pins, ownership and uncertain-request hold rules intact.
- Do not send real statements or resend uncertain model requests.
- Use 6 April through 5 April inclusive; card purchases use purchase date, bank debits use transaction date, CIS uses tax-month end.
- Invalid dates or missing case year fail closed.

## Review Focus

- A 5 April item is included and a 6 April item is excluded.
- A statement crossing 5 April retains the in-year lines after full-document reconciliation.
- A merchant with lines in both years keeps only in-year lines while retaining its classification.
- A CIS voucher with no readable period cannot silently enter a draft.
- An older confirmation cannot validate figures assembled under a new scope rule.

---

### Task 1: Pure year boundary

**Files:** Create `lib/statement-parse/tax-year-scope.ts`; test `lib/statement-parse/tax-year-scope.test.ts`.

**Interfaces:** `taxYearBounds(taxYear: string): {start:string;end:string}|null`; `dateInTaxYear(date:string,taxYear:string): boolean|null` where null means invalid input.

- [ ] Write tests for 2025/26 6 April–5 April inclusivity and invalid year/date.
- [ ] Run targeted Vitest and confirm expected failure.
- [ ] Implement the helper with existing `isIsoDate`.
- [ ] Run targeted Vitest and confirm pass.

### Task 2: Bank/card expense scope

**Files:** Modify `lib/bank-statements/pipeline.ts`, `lib/live-questions/case-proposals.ts`, relevant tests.

**Interfaces:** Consume `dateInTaxYear` after `candidateLinesForVerdict`; obtain the lead's year server-side on case reads.

- [ ] Add failing tests showing a mixed-year reconciled statement and a repeated merchant contribute only in-year purchases/debits to categorisation and case proposals.
- [ ] Run targeted tests and confirm expected failure.
- [ ] Filter before `groupCandidates` in both call sites; refuse or return unavailable on invalid year/date.
- [ ] Run targeted tests and confirm pass.

### Task 3: CIS review scope and customer explanation

**Files:** Modify `lib/cis-documents/review.ts`, `components/upload/CisTaxReview.tsx`, `components/upload/CisFiguresSummary.tsx`, relevant tests.

**Interfaces:** `getCisReviewDraft(leadId)` obtains the lead's year, scopes reconciled vouchers by `periodEnd`, returns `outOfYearFiles`, and versions confirmations with the scope policy.

- [ ] Add failing tests for an excluded 13th voucher, unknown period, and invalidated old confirmation; add UI copy assertion.
- [ ] Run targeted tests and confirm expected failure.
- [ ] Implement scope and customer notice.
- [ ] Run targeted tests and confirm pass.

### Task 4: Verification and staging

- [ ] Run full `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`, `npm run preview` and inspect output.
- [ ] Review code and create PR through normal branch workflow.
- [ ] Deploy staging after CI, confirm actual Worker version and flags.
- [ ] Re-read the existing 13-month synthetic case's CIS draft and case proposals without resending model requests; compare with source expectations.
- [ ] Capture Edge desktop/mobile screenshots of the customer review and questions status; monitor ledger, queue age and holds.
