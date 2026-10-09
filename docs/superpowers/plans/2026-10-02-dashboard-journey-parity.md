# Dashboard Journey Parity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make signed-in cases follow the same Documents → Questions → Form → payment → PDF sequence as private-link cases, with durable Form state.

**Architecture:** Keep the two credential types at route boundaries, load the same case outcome and entitlement for both, and render one shared Form close component. Continue using the shared expense form, authorisation component, prepared-return route, and private artifact store.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, Supabase service-role storage, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-02-dashboard-journey-parity-design.md`

## Global Constraints

- Never expose the upload token on a dashboard URL.
- Never charge until an exact PDF artifact has passed preflight.
- Use persisted amount and figures; never trust client-submitted prices or amounts.
- Preserve the existing 2025/26 and supported-region gates.
- `CaseOwnership` is a claim, always verified server-side.
- Private filing drafts expire 30 days after their last save.

## Review Focus

- Reload immediately after preflight must restore the review stage and preserve all filing values.
- A paid case must never offer a second charge after reload.
- A session must not open another customer's case by changing `?case=`.
- A token holder must not be able to claim a session-only case through a body field.
- A changed figure or filing field invalidates a previously prepared artifact.

---

### Task 1: Signed-in Documents station

**Files:** Create `app/dashboard/documents/page.tsx` and its test. Modify `app/dashboard/page.tsx`, `components/dashboard/CaseOverview.tsx`, and `lib/journey/stations.ts` with focused tests.

**Interfaces:** `JourneyNavSource` gains `{kind:"session";leadId:string;here:JourneyStation}`. Session destinations are dashboard routes, and case ownership is rechecked by the page.

- [ ] Write route tests for owned, unowned, empty, and expired case selection; write rail mapping tests.
- [ ] Verify new tests fail.
- [ ] Implement the Documents page from `CaseDocuments` and `CaseStatementUpload`; link to Questions; keep dashboard home as case picker and overview.
- [ ] Run focused tests and typecheck.
- [ ] Commit the tested slice.

### Task 2: Questions handoff without charging

**Files:** Modify `app/dashboard/questions/page.tsx`, `components/dashboard/CaseOverview.tsx`, and relevant tests.

**Interfaces:** A ready case offers `dashboard/return?case=<id>`; Questions renders no `AuthorizationFlow` or `CardMandateForm`.

- [ ] Write tests that ready cases link to Form, incomplete cases do not, and no payment control renders on Questions.
- [ ] Verify failure.
- [ ] Move dashboard authorisation/payment handoff to Form; keep shared questions and correction components.
- [ ] Run focused tests and typecheck.
- [ ] Commit the tested slice.

### Task 3: Shared Form close for both ownership proofs

**Files:** Modify `components/upload/ReturnCloseBody.tsx`, `app/upload/[token]/return/page.tsx`, `app/dashboard/return/page.tsx`, `app/api/upload/return-preview/route.ts`, `app/api/billing/retry/route.ts`, and relevant tests. Extract a focused shared case loader only where it removes real duplication.

**Interfaces:** Form body receives `ownership: CaseOwnership`, `reviewHref`, `documentsHref`, and route-specific preview input. Both route handlers resolve ownership before reading figures or artifacts. `PrepareReturnForm` and `AuthorizationFlow` remain the only form/payment implementations.

- [ ] Write tests for both access proofs, preview refusal, dashboard render stages, payment and paid download; verify they fail.
- [ ] Implement common case load and Form presentation, keeping server-derived fee, mandate, and entitlement.
- [ ] Run focused tests, typecheck, and a browser reload smoke test.
- [ ] Commit the tested slice.

### Task 4: Durable filing draft and review stage

**Files:** Add a Supabase migration, `lib/filing/filing-draft-store.ts`, `app/api/filing-draft/route.ts`, tests; modify `PrepareReturnForm`, Form pages, `app/privacy/page.tsx`, `config/retention.ts`, and cleanup/erasure inventory.

**Interfaces:** `GET`/`PUT /api/filing-draft` take `CaseOwnership`; the server resolves it to one lead. The stored record contains validated form values, a source-figure fingerprint, review/preflight state and expiry. No logs contain values. Preflight completion is committed after artifact storage succeeds.

- [ ] Write tests for ownership, validation, expiry, cross-case isolation, and reload/review restoration; verify failure.
- [ ] Implement the private store and API, then form autosave and restore with explicit saving/error state.
- [ ] Run focused tests, typecheck, lint and build.
- [ ] Confirm migration on the test Supabase project, then browser-test both URLs and reload points.
- [ ] Commit the tested slice.

### Task 5: End-to-end verification

**Files:** Add or update targeted Playwright tests for the route sequence.

- [ ] Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, and `npm run preview` if Cloudflare runtime code changed.
- [ ] Walk Documents → Questions → Form → preflight → sandbox payment → PDF on the dev server using an eligible 2025/26 case.
- [ ] Confirm no second charge after reload and no payment path for unsupported cases.
- [ ] Review branch diff for PII leakage, token disclosure, or false copy; commit any fixes.
