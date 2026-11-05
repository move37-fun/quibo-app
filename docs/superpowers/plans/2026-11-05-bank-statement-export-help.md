# Bank Statement Export Help Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give subcontractors a bank-specific PDF statement export guide from the Documents step.

**Architecture:** A focused client dialog owns the static bank-to-URL list and renders official links. `ParseProgressList` mounts one trigger inside its Bank statements family, which is shared by token and signed-in Documents routes.

**Tech Stack:** Next.js 16, React 19, TypeScript, Base UI dialog, Tailwind v4, Vitest and Testing Library.

**Spec:** `docs/superpowers/specs/2026-11-05-bank-statement-export-help-design.md`

## Global Constraints

- Keep all 22 banks and exact URLs from the approved spec, including its narrower-scope labels.
- Open external links in a new tab with `target="_blank"` and `rel="noopener noreferrer"`; never disclose the private token URL as a referrer.
- Reuse the existing `Dialog` and `Button` primitives; do not alter uploads, consent, account grouping, or progress.
- Avoid em dashes in UI copy. Code identifiers use American English.
- Visual verification uses the dedicated Edge testing profile with desktop and mobile screenshots in a visible folder.

## Review Focus

1. Empty Documents state: the bank help control appears when the bank uploader is available.
2. Several bank accounts: there is one help control, with no repeated trigger per account.
3. Bank files already present or uploads closed: help remains available in the Bank statements family when it is shown.
4. Private token route: every external link uses new-tab and no-referrer attributes.
5. Small screen and keyboard: dialog can scroll, close with Escape, and return focus to its trigger.

---

### Task 1: Bank export help dialog

**Files:**
- Create: `components/upload/BankStatementExportHelp.tsx`
- Test: `components/upload/BankStatementExportHelp.test.tsx`

**Interfaces:**
- Produces: `BankStatementExportHelp(): React.JSX.Element`, a self-contained trigger and dialog.
- Consumes: `Dialog`, `DialogContent`, `DialogDescription`, `DialogHeader`, `DialogTitle`, `DialogTrigger`, `Button` from `components/ui/`.

- [ ] **Step 1: Write failing tests.** Assert the trigger opens a dialog headed “Download your bank statements”; all 22 bank names appear once in the approved order; every link has the exact URL from the spec, `target="_blank"`, and `rel` containing `noopener noreferrer`; the four narrower-scope resources have accurate visible labels. Assert Escape closes the dialog and focus returns to the trigger.
- [ ] **Step 2: Run `npx vitest run components/upload/BankStatementExportHelp.test.tsx`.** Expect failure because the component does not yet exist.
- [ ] **Step 3: Implement `BankStatementExportHelp()` in `components/upload/BankStatementExportHelp.tsx`.** Keep one static typed list of names, URLs, and optional scope labels. Use a brief trigger label such as “How do I download my bank statements?”; explain that bank instructions open in a new tab. Make the dialog's list scroll within the viewport on mobile.
- [ ] **Step 4: Run `npx vitest run components/upload/BankStatementExportHelp.test.tsx`.** Expect all tests to pass.

### Task 2: Documents integration and verification

**Files:**
- Modify: `components/upload/ParseProgressList.tsx` inside `DocumentFamilyGroups`'s bank family.
- Test: `components/upload/ParseProgressList.test.tsx`

**Interfaces:**
- Consumes: `BankStatementExportHelp()` from Task 1.
- Produces: one trigger inside the Bank statements family whenever that family renders.

- [ ] **Step 1: Add failing integration tests.** Render `ParseProgressList` with `presentation="documents"` for an empty editable case and a case with multiple bank account groups. Assert exactly one bank help trigger is present after opening the Bank statements family. Assert it is absent from a state that renders only CIS or credit card families; check the existing bank-file, read-only family also has it. Reuse the test file's existing progress fixtures and mocks.
- [ ] **Step 2: Run `npx vitest run components/upload/ParseProgressList.test.tsx`.** Expect the new assertions to fail.
- [ ] **Step 3: Mount `BankStatementExportHelp` once as a child of the bank `DocumentFamilyGroup` in `ParseProgressList.tsx`.** Keep account-specific `AddMoreStatements` controls unchanged.
- [ ] **Step 4: Run `npx vitest run components/upload/BankStatementExportHelp.test.tsx components/upload/ParseProgressList.test.tsx`.** Expect pass.
- [ ] **Step 5: Run project gates.** `npm test`, `npm run lint`, `npm run typecheck`, and `npm run build`; run `npm run preview` if the Cloudflare runtime path is affected. Correct any failures caused by this work.
- [ ] **Step 6: Verify in the dedicated Edge profile.** Exercise the trigger, link opening, Escape/focus, and scrolling at desktop and mobile widths on a synthetic case; save screenshots to a visible review folder and give absolute paths in the handoff.
- [ ] **Step 7: Review the scoped diff, then commit the spec, plan, component and tests on a feature branch.** Do not stage pre-existing user changes. Use a Conventional Commit message and open a PR without pushing to main.
