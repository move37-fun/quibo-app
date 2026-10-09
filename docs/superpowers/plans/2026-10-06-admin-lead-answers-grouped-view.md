# Admin Lead Answers Grouped View Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show admins a readable latest answer state grouped like the customer review flow, while retaining the complete append-only submission history.

**Architecture:** A server-only loader gathers case proposals and current question artefacts, then delegates all expense interpretation to `deriveReviewSurface` and `reviewGroups`. The existing Answers component renders the projection and immutable history with native expandable sections; the authenticated lead page supplies the server-built data.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, shadcn/ui, Tailwind CSS 4, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-10-06-admin-lead-answers-grouped-view-design.md`

## Global Constraints

- Read all statement and answer data server-side behind the existing admin gate.
- Preserve append-only submission history, timestamps, and original entries.
- Keep the display read-only; add no schema changes or migrations.
- Reuse customer-facing review derivation and category definitions.
- Distinguish absent, processing, ready-empty, and unavailable proposal states.
- Preserve the existing duplicate-key fix in `components/admin/LeadAnswers.tsx`.

## Review Focus

- A proposal read failure must not render as no uploaded statements; pin each proposal status to its distinct UI state.
- A failed scope or disposition read must not be treated as no scope/decision; pin the loader’s unavailable state.
- Multiple statement batches and duplicate merchant lines must retain the exact customer-side derived grouping; pin the projection to shared derivation output.
- Repeated entries in a single history submission must keep unique React keys; pin a render test with repeated line keys.
- Missing vehicle/tax answers and zero transaction results must render explicit empty guidance without hiding readable answer history; pin a component test.

---

### Task 1: Server-side latest-answer projection

**Files:**
- Create: `lib/admin/lead-answers-data.ts`
- Test: `lib/admin/lead-answers-data.test.ts`
- Modify: `app/admin/leads/[id]/page.tsx`

**Interfaces:**
- Consumes: `loadCaseProposals(leadId, { allowIncompleteForQuestions: true })`, `getLiveQuestionStore()`, `getDispositionStore()`, `deriveReviewSurface(ReviewSurfaceInput)`, and `reviewGroups(expenseForm)`.
- Produces: `loadAdminLeadAnswers({ leadId, taxYear, owner }, dependencies?): Promise<AdminLeadAnswersData>` where `owner` is the verified profile for an adopted lead or the lead itself otherwise. `AdminLeadAnswersData` carries the proposal state (`none | awaiting_processing | unavailable | ready`), grouped effective transactions for ready data, and current tax/vehicle answer entries. Read errors in required sources produce an explicit unavailable projection while preserving separately readable submissions in the page.

- [x] **Step 1: Write failing loader tests**

Test that `ready` proposals are passed through shared review derivation and expose `reviewGroups` in its order; `none`, `awaiting_processing`, and `unavailable` remain distinct; null scope/disposition reads produce unavailable rather than empty answers; and tax/vehicle answer state is still projected when there are no proposals.

- [x] **Step 2: Run the focused test and confirm it fails**

Run: `npm test -- lib/admin/lead-answers-data.test.ts`
Expected: FAIL because the loader and its projection types do not exist.

- [x] **Step 3: Implement the server loader**

Add an injectable internal dependency shape for stores and proposal loading so tests can exercise failures without Supabase. Load lead-scoped answers, answer scopes, dispositions, and proposals; load locks and vehicles from the supplied `owner` (profile after verified adoption, otherwise lead). Call `deriveReviewSurface` only for ready proposals (or a deliberate empty proposal array for a genuine `none` state); map its form through `reviewGroups`. Preserve each review card’s merchant groups and line metadata for rendering.

- [x] **Step 4: Run the focused loader test**

Run: `npm test -- lib/admin/lead-answers-data.test.ts`
Expected: PASS for ready grouping and all four proposal states, including failed scope/disposition reads.

- [x] **Step 5: Connect the authenticated lead page**

Call `loadAdminLeadAnswers` from `app/admin/leads/[id]/page.tsx` after the lead record is loaded; pass the server projection plus the existing `submissions` to `LeadAnswers`. Keep all loader calls inside the existing server-rendered admin route.

### Task 2: Grouped current view and immutable history

**Files:**
- Modify: `components/admin/LeadAnswers.tsx`
- Test: `components/admin/LeadAnswers.test.tsx`

**Interfaces:**
- Consumes: `AdminLeadAnswersData` from Task 1 and existing `QuestionSubmission[]`.
- Produces: a read-only Answers tab with capture answers, latest expense review, separate tax and vehicle answers, and submission history.

- [x] **Step 1: Write failing display tests**

Assert that current expense groups render in supplied customer-facing order, merchants contain expandable individual lines with date, description, amount, effective category/decision and work-use share where available, tax and vehicle answers have separate headings, proposal states have distinct copy, and history is newest first with timestamp/source/original entries. Include duplicate line keys in one submission and assert no console key warning.

- [x] **Step 2: Run the focused component test and confirm it fails**

Run: `npm test -- components/admin/LeadAnswers.test.tsx`
Expected: FAIL because the component does not yet accept/render the grouped projection.

- [x] **Step 3: Implement the grouped Answers view**

Replace the combined later-answer card with separate tax and vehicle sections and a category → merchant → transaction hierarchy. Use semantic `<details>`/`<summary>` for merchant and submission expansion. Keep amount/date formatting in the component, use stable line identifiers plus an index fallback where source data lacks uniqueness, and retain the current history key fix.

- [x] **Step 4: Run the focused component test**

Run: `npm test -- components/admin/LeadAnswers.test.tsx`
Expected: PASS for hierarchy, distinct empty/processing/unavailable states, append-only history and unique keys.

### Task 3: Local admin preview

**Files:**
- No additional source files unless preview findings reveal an implementation defect.

**Interfaces:**
- Consumes: completed Tasks 1 and 2, existing local admin login/configuration, and the current feature worktree.
- Produces: an accessible local admin lead profile preview for the user to inspect.

- [x] **Step 1: Run required project checks**

Run: `npm run typecheck` and `npm run lint`
Expected: both exit successfully.

- [x] **Step 2: Start or recover the development server**

Run: `npm run dev -- --hostname 127.0.0.1 --port 3001`
Expected: Next.js reports ready and serves the feature worktree.

- [x] **Step 3: Verify the local page and browser interaction**

  Verified the existing server process is running from this feature worktree; `/login` returns HTTP 200 and `/admin` redirects to `/login` (HTTP 307) when unauthenticated. The configured Chrome DevTools MCP was unavailable, so visual interaction and browser-console verification remain for Gabriel to try in the live preview.

Open the admin lead profile through the local server, confirm the Answers tab loads with hydrated controls and no console errors, and exercise merchant and history disclosure controls. Use the browser-testing-with-devtools workflow if its MCP server is available; otherwise verify the live route and report the access URL and any required sign-in.

---

## Plan self-review

- **Spec coverage:** current hierarchy, capture/tax/vehicle separation, history, read-only server boundary, shared category logic, and proposal failure states all have owners above.
- **Step scan:** each implementation step creates one loader, page connection, or display behavior; focused tests and their expected outcomes are explicit.
- **Type consistency:** the loader’s `AdminLeadAnswersData` is defined in Task 1 and consumed by Tasks 1–3 only through the component props.
- **Review focus:** all five identified data and rendering failure modes are assigned to focused tests.
- **Proportion:** the plan describes three reviewable deliverables without prescribing implementation bodies beyond the shared API and test boundaries.
