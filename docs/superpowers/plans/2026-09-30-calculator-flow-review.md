# Calculator Flow Review Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Make the 36-document journey finish processing and make the Questions page's status, provenance, and navigation match the saved return.

**Architecture:** Fix the CIS counter at its source, then align customer status and navigation with server readiness. Preserve batch-scoped statement provenance through the expense pipeline. Keep the existing expense card and answer model, and repair Van Costs selection in the same claim path the server uses.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, Vitest, Tailwind v4, Cloudflare Workers.

**Spec:** `docs/superpowers/specs/2026-09-30-calculator-flow-review-design.md`

## Global Constraints

- British English prose and copy; American English identifiers. No em dash in user-facing copy.
- Preserve the Van / Other choices and method-lock protections.
- Keep upload tokens in POST bodies and hard navigations, never query strings or soft navigation.
- Keep document storage private and signed URL access server-authorized.
- Do not alter the unrelated waitlist branch or its untracked file.

## Review Focus

- Twelve CIS files across the chain boundary: files 11 and 12 reach terminal states.
- A failed CIS file: the review offers manual fallback without treating the printed materials as a paid cost.
- An older bank batch followed by a card batch: Owner Drawings points to the bank file, never the card file.
- A previously excluded van payment: reselecting it restores its counted value and row style.
- An unfinished Questions step: Form has no link even after one answer exists.

---

### Task 1: CIS pipeline continuation

**Files:** `lib/cis-documents/pipeline-lease.ts`, `lib/cis-documents/pipeline-runner.ts`, focused tests.

**Interfaces:** `withinCisPipelineCaps` checks submission/daily caps; `chainDepth` alone controls the invocation chain.

- [x] Add a failing test for hop 10 in a fresh chain with two files outstanding.
- [x] Verify it fails for the hop ceiling.
- [x] Separate the hop and chain-depth conditions and stop scheduling a no-op continuation.
- [x] Run focused tests and confirm the twelve-file sequence completes.

### Task 2: CIS status and questions

**Files:** `components/upload/ParseProgressList.tsx`, `components/upload/CisTaxReview.tsx`, `app/upload/[token]/questions/page.tsx`, focused tests.

**Interfaces:** The Questions page exposes one CIS status; `CisTaxReview` refreshes until terminal; the document check gives visible feedback.

- [x] Add regression tests for one waiting message, status refresh, and the CIS review/manual-fallback question paths.
- [x] Verify manual entry still works when all CIS statements are unreadable.
- [x] Implement the smallest coordinated refresh and copy change, preserving the current review confirmation contract.
- [x] Run the focused tests.

### Task 3: Return navigation

**Files:** `lib/journey/stations.ts`, token Questions page, redirector as needed, focused tests.

**Interfaces:** A `formReady` fact from outstanding questions, document readiness and CIS confirmation gates the Form link.

- [x] Add a failing test with one saved answer and outstanding categories.
- [x] Verify the Form link is currently offered.
- [x] Gate the rail and ending from return readiness, retaining the destination guard.
- [x] Run focused tests.

### Task 4: Batch-scoped statement provenance

**Files:** `lib/expense-categorize/types.ts`, `lib/live-questions/case-proposals.ts`, statement opener and payment display modules, both Questions pages, focused tests.

**Interfaces:** Each candidate line carries a source reference `{batchId, fileIndex}`; opener resolves that pair under the current ownership proof.

- [x] Add a regression test for an Owner Drawings bank line in an older batch followed by a card batch.
- [x] Verify the older batch's source index and batch id are retained together.
- [x] Carry and render the batch-scoped reference without relaxing route authorization.
- [x] Run focused tests.

### Task 5: Van Costs merchant selection

**Files:** `components/dashboard/ExpenseCardView.tsx`, `components/dashboard/PaymentSelection.tsx` and focused tests.

**Interfaces:** Selecting a payment persists a claimable line decision under the existing answer and method-lock rules.

- [x] Add tests for merchant grouping and a previously excluded payment selected again.
- [x] Verify the old write sent a zero work-use share for that selected payment.
- [x] Make the selection's saved state match the server claim path while preserving Van / Other choices.
- [x] Run focused tests.

### Task 6: Scrolling and amount controls

**Files:** token Questions page, `components/dashboard/ExpenseFormPage.tsx`, `app/globals.css`, focused layout checks.

**Interfaces:** Desktop summary column remains sticky; numeric amount fields have no spinner controls.

- [x] Confirm the page's overflow wrapper prevents sticky positioning.
- [x] Replace the overflow behavior that traps sticky and add narrowly scoped spinner CSS.
- [x] Verify desktop sticky positioning and numeric input styling in a browser, plus typecheck and lint.

### Task 7: Full verification and review server

**Files:** documentation only where needed.

- [x] Run `npm test`, `npm run typecheck`, `npm run lint`, and `npm run build`; resolve failures.
- [x] Build and serve the Cloudflare runtime locally on an unused port.
- [x] Review the diff for statement disclosure and tax calculation regressions.
- [x] Start `npm run dev -- --port 3031` from this worktree and verify a response from the user's route.
- [x] Commit the verified branch and report its location, tests, and remaining runtime limitations.
