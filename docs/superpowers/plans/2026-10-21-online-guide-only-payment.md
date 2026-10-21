# Online-guide-only Payment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Remove generated return PDFs from the paid flow and all generated-return download routes while keeping a fast, secure online filing guide.

**Architecture:** Payment uses the immutable authorization snapshot and verifies guide readiness without rendering. The boxes API is the sole customer deliverable. Retired PDF routes refuse requests; stored historical data remains for audit and rollback.

**Tech Stack:** Next.js 16, React 19, TypeScript, Vitest, Playwright/Edge, Cloudflare Workers, Stripe test mode.

**Spec:** `docs/superpowers/specs/2026-10-21-online-guide-only-payment-design.md`

## Global Constraints

- Preserve the current uncommitted online-guide changes in the shared checkout.
- Keep session/MFA and token ownership checks, the declaration gate, frozen figures, payment idempotency, and stored fee.
- Never expose PDF bytes from a generated-return route; do not alter uploaded source-document access.
- Keep existing storage and artifact columns; relax the published-revision constraint before deploying the worker.
- Use British English in prose and American English in identifiers.

## Review Focus

- A net-loss or unsupported-year case must refuse before any charge.
- A paid customer must reopen the guide with the exact purchased figures after later answer changes.
- A failed or pending charge must never unlock the guide; retry must never double-charge.
- A receipt token must open only its bound original guide, not a revision or a PDF.
- An old `format=pdf` or `format=preflight` request must return no PDF bytes even with valid ownership.

---

### Task 1: Replace PDF readiness with guide readiness

**Files:** `app/api/dashboard/authorize/route.ts`, `app/api/billing/retry/route.ts`, their tests, and a focused shared guide validator if needed.

**Interfaces:** `preparePaidReturn(snapshot, { retained: true })` validates the saved guide figures; authorization stores the existing snapshot and optional artifact ID stays absent for new purchases.

- [x] Add failing tests showing first authorization and retry succeed without calling PDF preflight or artifact storage, while invalid guide figures refuse before `chargeFilingFee`.
- [x] Run the focused tests and confirm the expected failures.
- [x] Remove PDF preflight, artifact readiness, and recovery from both charge paths; validate the guide from the same frozen figures they persist or read.
- [x] Run focused tests until green, including pending/failed/idempotent charge cases.

### Task 2: Retire generated-return access

**Files:** `app/api/prepared-return/route.ts`, `app/api/file-help/preview/route.ts`, `app/dev/return-preview/pdf/route.ts`, revision PDF helper/consumer files, and relevant route tests.

**Interfaces:** `format=boxes` retains its existing ownership/payment contract; `format=pdf` and `format=preflight` return no bytes for every ownership mode.

- [x] Add failing route tests for case, receipt, revision, anonymous, sample, and development PDF requests.
- [x] Confirm the tests fail against current PDF delivery.
- [x] Remove reachable PDF generation branches and customer controls; keep the boxes/guide branch and security gates.
- [x] Run route and component tests until green.

### Task 3: Align user-facing flow and documentation

**Files:** Customer payment/receipt/revision components and focused tests; `.claude/rules/filing.md`, `.claude/rules/billing.md`, `CLAUDE.md`, and relevant customer copy.

**Interfaces:** The paid result and receipt link always open the online guide, and errors mention the guide rather than PDF generation.

- [x] Add or update tests that would fail if a PDF button, automatic PDF request, or PDF-specific payment error reappears.
- [x] Update only active code and docs that claim a PDF is the paid deliverable; preserve historical records as history.
- [x] Run focused tests, lint, and typecheck.

### Task 4: Verify staging behavior and performance

**Files:** No product files unless evidence exposes a defect.

- [x] Run `npm test`, `npm run typecheck`, `npm run lint`, and `npm run build`.
- [x] Run a Cloudflare Worker preview on port 8791 because port 8787 is occupied.
- [ ] Measure the changed authorization request and full paid guide on staging after deployment; Edge blocked test-card entry, and the local fixture has no Stripe charge.
- [x] Capture desktop and mobile screenshots, verify paths, and report the Stripe test-card restriction separately.
- [x] Check `git diff` for unrelated changes and present measured results and remaining limitations.

### Task 5: Publish revisions without a PDF

**Files:** `lib/return-revisions/{service,store,purchase,types}.ts`, their tests, and `supabase/migrations/20261021190000_online_guide_revision_publication.sql`.

- [x] Remove PDF staging from revision publication and allow a null artifact ID.
- [x] Bind and reopen historic purchases by their frozen figure digest even if the legacy artifact differs.
- [x] Replace the published-revision database constraint and RPC while retaining legacy caller support.
- [x] Exercise the migration and guide-only publication in disposable PostgreSQL 17.
