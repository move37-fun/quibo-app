# Questions Reference Follow-ups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish the approved HTML-inspired Questions review on both customer routes, with truthful merchant controls, shared totals, excluded-cost explanations, statement coverage, and CIS figures.

**Architecture:** Keep `buildExpenseForm`/`applyAnswers` as the claim authority and add small pure review projections for display. Reuse existing shadcn controls, statement coverage, source opening, and CIS review services; the dashboard and token pages supply their own verified case data to shared components.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript 5 strict, Tailwind CSS 4, shadcn/ui `base-nova` on Base UI, Vitest.

**Spec:** `docs/superpowers/specs/2026-09-29-questions-reference-followups-design.md`

## Global Constraints

- Work in the existing `feature/questions-reference-port` worktree; keep `http://localhost:3027/dev/questions-preview` available for review.
- Commit after each major change. Do not open a pull request until Gabriel confirms the live result is satisfactory.
- Preserve the tax engine, category-specific questions, current ownership checks, and file-opening audit path. No new product dependencies or CSS tokens are needed.
- Use shadcn components and semantic theme tokens; all amounts are integer pence rendered in pounds sterling. Do not infer bank/card source or statement coverage from filenames.
- Test first for changed behavior. Run the focused tests and `npm run lint` before each commit; run the full repo gates at the end.

## Review Focus

1. A merchant with a saved non-shortcut share, such as 87.72%, keeps it when revisiting **Some work**; Task 1 pins this.
2. A positive fraction below 1% and a fraction rounding to 100% with money still left out never get misleading labels; Task 3 pins this.
3. Missing source metadata never turns a bank statement into a card badge by reading its filename; Task 4 pins this.
4. Rescuing one AI-excluded payment while another remains excluded, or while a required category answer is pending, cannot double count either payment; Task 6 pins this.
5. A new CIS evidence version cannot display an old correction as current, and an unavailable read cannot show £0 as fact; Task 8 pins this.

---

### Task 1: Merchant choices, shortcuts, and header

**Files:** Modify `components/dashboard/CategoryCardGroup.tsx`, `components/dashboard/ExpenseCardView.tsx`; test `components/dashboard/CategoryCardGroup.test.tsx`, `components/dashboard/ExpenseCardView.test.tsx`, `components/dashboard/ExpenseFormPage.test.tsx`.

**Interfaces:** `MerchantSection` supplies `openPayments(): void` to its `ExpenseCardView` child. `ExpenseCardViewProps` gains `onRequestOpenPayments?: () => void`. Saved share values still flow through `values` and `onSavePair`; the shortcut buttons call the same percentage handler as the input.

- [ ] **Step 1: Write failing component tests.** Assert `Some work` shows 50 and shortcuts 25/50/75/90 for a new merchant, requests an open payment disclosure, and preserves a saved 87.72 share when revisited. Assert All work/All personal hide the percentage, and Food/Travel/Van keep their distinct controls. Assert the compact card's name, totals, work choices, and category are in one merchant header region with a separate labeled payment button.
- [ ] **Step 2: Run the focused tests and observe the specific failures.** `npm test -- components/dashboard/ExpenseCardView.test.tsx components/dashboard/CategoryCardGroup.test.tsx components/dashboard/ExpenseFormPage.test.tsx`.
- [ ] **Step 3: Implement the compact merchant header and one share control.** Keep `MerchantSection` mounted and keyed as today; pass an open callback down instead of clicking the disclosure programmatically. Use existing shadcn `RadioGroup`, `Select`, `Button`, and `Collapsible`. Stack the header's controls responsively and retain the `data-merchant-focus`/fragment behavior.
- [ ] **Step 4: Verify focused tests, lint, and the live preview.** Check a generic merchant at desktop and mobile widths, including a tick changing its counted value.
- [ ] **Step 5: Commit.** `feat: bring merchant decisions into the review header`.

### Task 2: Plain saved-cost table

**Files:** Modify `components/dashboard/ManualCostsControl.tsx`; test `components/dashboard/ManualCostsControl.test.tsx`.

**Interfaces:** The `items` order is the displayed saved order. No sorting state or sorting buttons remain; `onSave`, `onSaved`, and `onJumpToManualCost` stay unchanged.

- [ ] **Step 1: Write a failing test** with intentionally nonalphabetical saved costs. Assert their row order matches `items`, table headers are text rather than buttons, and no `aria-sort` appears; add/move/delete still save and update the total.
- [ ] **Step 2: Run** `npm test -- components/dashboard/ManualCostsControl.test.tsx` and confirm the order/header assertion fails.
- [ ] **Step 3: Remove `SortColumn`, sort state, `sorted`, `sortBy`, and sortable header buttons; map `savedItems` directly.** Keep shadcn `Table` elements and other actions.
- [ ] **Step 4: Run the focused test and `npm run lint`; inspect the preview table.**
- [ ] **Step 5: Commit.** `feat: keep added costs in saved order`.

### Task 3: One group-summary projection for headings and rail

**Files:** Create `lib/expense-form/review-group-summary.ts` and `.test.ts`; modify `components/dashboard/ExpenseFormPage.tsx`, `CategoryCardGroup.tsx`, `ReviewSummaryRail.tsx`; test their corresponding `.test.tsx` files.

**Interfaces:** Export `reviewGroupSummaries(form: ExpenseForm, vanPurchasePence: number): readonly ReviewGroupSummary[]`, where each entry has `id: ReviewCostGroupId`, `foundPence`, `countedPence`, `waitingPence`, and `countedPercentLabel: string | null`. Keep `reviewTotals` as the overall rail's claim projection; this new function owns only per-group display.

- [ ] **Step 1: Write failing pure and rendered tests.** A partial merchant, moved merchant, manual cost, and eligible outright van purchase each contribute once to the expected group. Pin `under 1%`, `99%` when a remainder exists, `0%`, and no percentage for zero found or inapplicable allowance. Assert heading and sidebar both say `£X counted of £Y found` from the same summary after a payment tick.
- [ ] **Step 2: Run** `npm test -- lib/expense-form/review-group-summary.test.ts components/dashboard/CategoryCardGroup.test.tsx components/dashboard/ReviewSummaryRail.test.tsx components/dashboard/ExpenseFormPage.test.tsx` and confirm the new assertions fail.
- [ ] **Step 3: Implement `reviewGroupSummaries` in integer pence and pass each entry into both UI consumers.** Do not recompute group money in JSX; leave untied allowances named in the overall rail and keep held amounts separate.
- [ ] **Step 4: Run focused tests and `npm run lint`; verify headings and rail in the live preview.**
- [ ] **Step 5: Commit.** `feat: share Questions cost-group totals`.

### Task 4: Bank, card, and mixed-source badges

**Files:** Modify `lib/live-questions/case-proposals.ts`, `components/dashboard/StatementOpener.tsx`, `components/dashboard/CategoryCardGroup.tsx`, both Questions route pages and `app/dev/questions-preview/preview.tsx`; create `lib/expense-form/source-families.ts` and `.test.ts`; update relevant route/component tests.

**Interfaces:** `CaseProposals.ready` adds `fileFamilies: readonly ("bank" | "credit_card" | null)[]`, index-aligned with `fileNames` from the newest contributing batch. `StatementOpenerProvider` accepts that list. Export `sourceFamiliesForCard(card: ExpenseCard, fileFamilies: readonly ("bank" | "credit_card" | null)[]): readonly ("bank" | "credit_card")[]` with stable Bank-then-Card order. A missing source type stays `null` for this display projection; the loader's existing fallback for blocked-family reporting does not prove a merchant's source.

- [ ] **Step 1: Write failing tests** for bank-only, card-only, mixed, missing/out-of-range indexes, and a misleading filename. Assert the rendered merchant badges reflect typed families and retain neutral fallback when none are known. Assert the route loader keeps names/families index-aligned.
- [ ] **Step 2: Run the source helper, case-proposals, provider, and merchant tests to see the expected failures.**
- [ ] **Step 3: Carry batch-file `sourceType` through the existing loader and provider, derive each merchant's badges from its line `sourceFileIndex`, and leave the document opener contract intact.** No filename matching.
- [ ] **Step 4: Run focused tests and `npm run lint`; inspect at least a mixed-source rendered fixture and click a source link.**
- [ ] **Step 5: Commit.** `feat: label merchant statement sources`.

### Task 5: Structured personal reasons and excluded fixtures

**Files:** Modify `lib/expense-categorize/types.ts`, `protocol.ts`, `categorize.ts` and their tests; modify `lib/expense-form/types.ts`, `build.ts`, `review-groups.ts` and their tests; modify `lib/expense-form/specimen-fixture.ts`, `app/dev/questions-preview/preview.test.tsx` and fixture data as needed.

**Interfaces:** Personal outcomes gain optional `personalReason: "food_shopping" | "ordinary_clothing" | "other"` for existing stored proposals. The classifier protocol requests a required nullable `personalReason` on each new assignment; personal assignments supply one of those values, and other outcomes supply `null`. `ExpenseCard` gains `aiExclusionOrigin: { kind: "personal" | "never_allowable" | "place_unknown" | "cash_withdrawal"; personalReason?: ... } | null`, which remains set after a correction. `excludedReviewGroups` uses origin metadata and adds `ordinary_clothing` with the HTML's guidance; an absent/unrecognized subtype maps to Other personal spending.

- [ ] **Step 1: Write failing classifier and review-group tests.** Assert an ordinary-clothing assignment retains the structured reason, low-confidence personal still becomes unplaceable, the deny list still wins, and an older personal outcome maps to Other personal spending. Assert Clothing has its own guidance and a rescued AI-origin card remains in its original reason group while a customer-selected All personal card does not enter it. Add preview assertions for clothing, other personal, place-unknown, and cash-withdrawal fixtures.
- [ ] **Step 2: Run the focused classifier, build, review-group, and preview tests; record the expected failures.**
- [ ] **Step 3: Add the optional structured reason through the model schema and durable proposal outcome, then project immutable AI origin onto cards.** Use the origin only for display grouping. Add fictional, opt-in preview examples with openable fixture sources; never parse free-text reasons to classify clothing.
- [ ] **Step 4: Run focused tests and `npm run lint`; inspect `?excluded=1` in the browser.**
- [ ] **Step 5: Commit.** `feat: explain AI-excluded clothing separately`.

### Task 6: Left-out and rescued totals without duplicate claims

**Files:** Create `lib/expense-form/excluded-review-summary.ts` and `.test.ts`; modify `components/dashboard/ExpenseFormPage.tsx`, `CategoryCardGroup.tsx` and their tests; pass the needed current `AppliedAnswers` projection from both route pages and the development preview.

**Interfaces:** Export `excludedReviewSummary(proposals: readonly Proposal[], applied: AppliedAnswers): ExcludedReviewSummary` with `leftOutPence`, `rescuedPaymentCount`, `rescuedFoundPence` (original gross payment value), and per-reason merchant rows. Determine confirmed rescued payment identities from `applied.confirmed` subsets using `dispositionKeys`; do not treat merely selected or awaiting follow-up rows as rescued. The section renders original AI merchants even after a correction and can link confirmed rescued rows to their selected group. Extend `reviewGroupSummaries` from Task 3 so a destination group's found value includes only the rescued payment identities, while its counted value uses the confirmed claim amount after any apportionment.

- [ ] **Step 1: Write failing tests** for one rescued and one still-left-out payment, all rescued, a correction still waiting on apportionment, a customer-selected All personal merchant, and a blocked double claim. Assert `leftOutPence + rescuedFoundPence` reconciles to original AI-excluded payment spend where applicable, while the destination group's counted claim follows `applied.confirmed` and is never duplicated.
- [ ] **Step 2: Run** `npm test -- lib/expense-form/excluded-review-summary.test.ts components/dashboard/ExpenseFormPage.test.tsx` and confirm the new assertions fail.
- [ ] **Step 3: Implement the pure summary from original AI provenance and current applied claim subsets; render the section total and put-back badge.** Keep its merchant/payment view available after rescue, and leave category-specific pending corrections marked left out until claimable.
- [ ] **Step 4: Run focused tests and `npm run lint`; click individual rescue controls in the excluded preview and verify the group and overall totals.**
- [ ] **Step 5: Commit.** `feat: show remaining excluded and rescued payments`.

### Task 7: Reuse statement coverage on dashboard Questions

**Files:** Modify `components/upload/StatementCoverage.tsx`, `components/upload/ParseProgressList.tsx`, `lib/upload/statement-coverage.ts`, `lib/live-questions/case-proposals.ts`, `app/dashboard/questions/page.tsx`, `app/dev/questions-preview/preview.tsx`; update their tests and `app/dashboard/questions/page.test.tsx`.

**Interfaces:** Export `CoverageDocument` from `StatementCoverage.tsx` with `name`, `family`, `state`, `periodStart`, `periodEnd`, and `address: { kind: "token_ref"; fileRef: string } | { kind: "batch_index"; groupId: string; index: number } | null`. `StatementCoverage` receives `{ files: readonly CoverageDocument[]; taxYear: string; ownership: CaseOwnership }`; the pure `statementCoverage` accepts the minimal period/state shape. Extend `CaseProposals.ready` with read-period/file-address metadata assembled across every contributing batch from already loaded reconciled statuses, without any storage path in the client model. This separate coverage list must not reuse the newest-batch-only `fileNames` index space used for payment links.

- [ ] **Step 1: Write failing tests.** Dashboard Questions renders one existing coverage card from parsed periods; private-link Questions still renders exactly one. A month with no complete read period stays missing, an unreadable file does not cover it, and a file with no open address offers no false working link. Session and token month links send their respective proof/address to the existing audited file URL route.
- [ ] **Step 2: Run** `npm test -- lib/upload/statement-coverage.test.ts components/upload/ParseProgressList.test.tsx app/dashboard/questions/page.test.tsx 'app/upload/[token]/questions/page.test.tsx'` and confirm the new assertions fail.
- [ ] **Step 3: Generalize the component's file access input, project dashboard coverage metadata from the case loader, and mount the component on dashboard Questions.** Map the token progress files into the same input; keep the current strip, bank/card rows, and earlier-step mounts intact. Add representative fixed period metadata to the preview.
- [ ] **Step 4: Run focused tests and `npm run lint`; inspect dashboard/token coverage at narrow width and test a real permitted file link.**
- [ ] **Step 5: Commit.** `feat: show existing coverage on dashboard Questions`.

### Task 8: Read-only CIS figures beside existing corrections

**Files:** Create `components/upload/CisFiguresSummary.tsx` and `.test.tsx`; modify `lib/cis-documents/review.ts` and its tests, `components/upload/CisTaxReview.tsx`, both Questions route pages, development preview, and route/component tests.

**Interfaces:** `CisFiguresSummary({ draft }: { draft: CisReviewDraft })` renders ready figures as gross, deducted, and derived net; waiting/unavailable states render status text and `not_required` renders nothing. `getCisReviewDraft(leadId)` returns current-evidence confirmed `grossPence`, `deductedPence`, and `materialsPence` when a matching confirmation exists; otherwise it returns the reconciled draft. It retains `confirmed`, `failedFiles`, and `evidenceVersion` semantics.

- [ ] **Step 1: Write failing tests.** Assert `£42,000.00` gross, `£8,400.00` deducted, and `£33,600.00` net for the approved specimen; a saved correction survives reload in both summary and edit form; changed evidence invalidates that correction; waiting/unavailable states show no fabricated £0; failed-file count is visible. Assert both routes mount the summary above cost groups without removing the private-link correction form.
- [ ] **Step 2: Run** `npm test -- components/upload/CisFiguresSummary.test.tsx components/upload/CisTaxReview.test.tsx app/dashboard/questions/page.test.tsx 'app/upload/[token]/questions/page.test.tsx'` plus the CIS review-domain test, and confirm the new assertions fail.
- [ ] **Step 3: Read current-version saved confirmation amounts in `getCisReviewDraft`, build the shared display component, and mount it on both routes.** Net is `grossPence - deductedPence`, never persisted or inferred from a bank transfer. Supply fictional CIS figures in the preview.
- [ ] **Step 4: Run focused tests and `npm run lint`; inspect the preview and a corrected private-link flow.**
- [ ] **Step 5: Commit.** `feat: summarize CIS income on Questions`.

### Task 9: Whole-page verification and live review

**Files:** Only focused fixes to files above if a concrete check fails; append corrections to the relevant scoped rule and `docs/corrections-log.md` when a new trap is found.

**Interfaces:** No new public interfaces.

- [ ] **Step 1: Run** `npm test`, `npm run typecheck`, `npm run lint`, and `npm run build`. If a Cloudflare-facing route or loader changed, also run `npm run preview` per the project guide. Record any pre-existing warning separately from a new failure.
- [ ] **Step 2: In a real browser, exercise the preview at `http://localhost:3027/dev/questions-preview` and `?excluded=1`: Some work/shortcuts, payment ticks, category moves, plain added-cost table, source badges and links, AI exclusions/rescues, group/sidebar reconciliation, coverage, CIS figures, keyboard controls, and a mobile viewport.** Confirm no console errors or overflow.
- [ ] **Step 3: Fix only defects exposed by Step 1 or 2, rerun the affected gate, and commit the fix with a Conventional Commit message.** Leave the worktree clean and the dev server running.
- [ ] **Step 4: Send Gabriel the live URL and a concise list of what changed and what passed.** Wait for his satisfaction confirmation before opening the pull request.
