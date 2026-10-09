# Autonomous Calculator Close Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Complete an eligible 2025/26 calculator claim through document extraction, questions, verified PDF, payment, and automatic final download without staff.

**Architecture:** Reuse the token journey and document pipelines. A shared server readiness decision gates preview and payment. Authorization stores the complete figure and calculation provenance; the PDF renders the same snapshot. A separate payment entitlement gates every clean-output endpoint.

**Tech Stack:** Next.js 16, React 19, TypeScript, Supabase, Stripe, @libpdf/core, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-09-30-autonomous-calculator-close-design.md`

## Global Constraints

- Only signed-off 2025/26 SA100/SA103S rules and supported regions may produce a PDF.
- Uploaded documents and AI output are untrusted evidence, not tax rules.
- A chargeable case cannot receive clean output until payment status is `succeeded`.
- No tax-identity PII is persisted by this release.
- Keep token ownership checks and source-document privacy intact.

## Review Focus

- A charge that fails after authorization must not unlock the PDF, and a retry must not create a second authorization.
- A new upload after preview must invalidate the old calculation before payment.
- A disposal must reach box 10 in the preview, snapshot and paid PDF.
- An unsupported TR2 answer must be refused before the fee is taken.
- A previous tax year's uploaded data must not enter the 2025/26 figure.

---

### Task 1: Freeze and print every supported figure

**Files:** authorization migration/store and tests; preview route; token return page; prepared-return route; filing tests.

- [ ] Write a failing test for nonzero disposal proceeds in the authorized snapshot and both PDFs.
- [ ] Add box 10 to the append-only authorization snapshot and thread it through all preparation paths.
- [ ] Verify focused tests and typecheck.

### Task 2: Model readiness and actionable refusals

**Files:** new `lib/filing/return-readiness.ts` and tests; preview/page routes; `ReturnCloseBody` and tests.

- [ ] Write failing tests for processing, fixable, unsupported, and ready states, including withheld values.
- [ ] Use one server decision for preview and close eligibility; return reason codes and destinations.
- [ ] Render specific actions instead of a generic human-review message.
- [ ] Verify focused tests.

### Task 3: Validate filing details before payment

**Files:** prepared-return validation/preflight route and tests; `PrepareReturnForm` and `ReturnCloseBody` plus tests.

- [ ] Write a failing test proving an unsupported TR2 answer takes no payment and cannot advance.
- [ ] Add a token-owned preflight that validates all identity/form answers without returning clean figures.
- [ ] Move declaration and identity validation ahead of the authorization/payment control.
- [ ] Verify focused tests and typecheck.

### Task 4: Gate delivery on confirmed payment and support retries

**Files:** payment entitlement/retry route and tests; prepared-return route; `AuthorizationFlow`, `ReturnCloseBody`, and tests.

- [ ] Write failing tests for `failed`, `charge_pending`, `succeeded`, and free cohorts at both clean-output formats.
- [ ] Require server-confirmed success on every authorized clean-output request.
- [ ] Offer card replacement and idempotent charge retry after a decline without re-authorizing.
- [ ] Automatically download after success and keep a manual retry control.
- [ ] Verify focused tests and typecheck.

### Task 5: Include calculation and evidence explanation

**Files:** authorization snapshot migration/store; new report builder and PDF appendix; preview/final routes and tests.

- [ ] Write failing tests for every answer kind, source summary, box arithmetic, and preview/final equality.
- [ ] Snapshot scoped answers and provenance at authorization, then render a readable appendix from that snapshot.
- [ ] Verify PDF extraction, focused tests and typecheck.

### Task 6: Walk the whole journey and finish

**Files:** end-to-end tests, relevant docs and local preview configuration.

- [ ] Start from Calculator input and complete upload, AI review, questions, preflight, payment and PDF in browser tests.
- [ ] Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, and `npm run preview` for Worker behavior.
- [ ] Review the full diff, check source privacy and payment invariants, and commit only after green checks.
- [ ] Leave a dev server running and provide a testing checklist and box-calculation explanation.
