# Questions Reference Port Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make both live Questions routes match the approved one-page HTML experience and count saved, manually added work costs in the same tax figure the customer authorises.

**Architecture:** Keep `deriveReviewSurface`, `ExpenseFormPage`, the current card fields, payment ledger and `/api/dashboard/answers` as the one answer flow. Add a typed manual-cost answer and pure projections, then use a review-only group mapping to present the HTML's nine groups without changing the signed-off tax taxonomy. Recompute and authorisation use the saved answer, never a browser-only total.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Tailwind v4, shadcn `base-nova` on Base UI, Vitest, Playwright, Cloudflare/OpenNext.

**Spec:** `docs/superpowers/specs/2026-09-25-questions-reference-port-design.md`

## Global Constraints

- Work only in `.claude/worktrees/feature+questions-reference-port` on `feature/questions-reference-port`; the worktree and design-spec commit `4692e6f` already exist.
- Node baseline is `.nvmrc` (at least 22). Use the repo's npm lockfile and installed shadcn components; Base UI uses `render`, never Radix `asChild`.
- Prose, customer copy, comments and commits use British English; identifiers use American English. User-facing copy contains no em dash.
- Use semantic Quibo tokens. Tailwind v4 is CSS-first; do not add a Tailwind config or copy the HTML's fixed colours.
- Preserve the two ownership proofs, answer-scope filtering, vehicle method lock, live-question runner, tax-year/region gates, and the return-authorisation snapshot.
- The HTML's numbers and contractor are fixtures. No production migration or dual-format reader is needed because there have been no users.
- Do not add a tax category or rate. The nine visible cost groups are a presentation mapping onto the existing `ExpenseCategoryId` taxonomy.
- Before **each** major commit, run `npm test` and `npm run lint`; run `npm run typecheck` for TypeScript changes. Run `npm run build` and Worker preview after the full change.
- Leave a local dev server running for Gabriel's review. Open a PR only after Gabriel says the implementation is satisfactory.

## File Structure and Interfaces

| Unit | Responsibility |
| --- | --- |
| `lib/expense-form/manual-costs.ts` | Define `ReviewCostGroupId`, the nine group labels/order, `ManualCostItem`, group-to-tax-category mapping, validation, saved-answer extraction and totals. No React or I/O. |
| `lib/expense-form/review-groups.ts` | Map existing `ExpenseCard`s and manual items into the nine display groups. Never decide tax allowability. |
| `lib/expense-form/review-totals.ts` | Derive counted/waiting/left-out bands and their category/merchant drill-down from one form/ledger/manual-cost input. |
| `components/dashboard/ManualCostsControl.tsx` | Four-field add form, sortable register, change-group/delete/jump and serialised writes of the whole answer. |
| `components/dashboard/ReviewSummaryRail.tsx` | Segmented bar, breakdown popovers, progress, confirm response and group index. Receives derived data; owns no tax calculation. |
| Existing `ExpenseFormPage`, `CategoryCardGroup`, `ExpenseCardView` | Compose the one-page review, compact group and merchant rows, keep existing field and payment controls. |
| Existing `POST /api/dashboard/answers`, `lib/recompute/*` | Validate and persist the answer; include its total once in box 20 and the authorisation snapshot. |

The pure contract established in Task 1 is:

```ts
type ReviewCostGroupId =
  | "tools_and_equipment" | "materials" | "van" | "protective_clothing"
  | "phone_and_internet" | "travel_and_accommodation" | "food"
  | "professional_fees" | "other";

interface ManualCostItem {
  id: string; // browser-generated UUID, stable on category changes
  label: string;
  group: ReviewCostGroupId;
  category: ExpenseCategoryId; // must equal categoryForReviewGroup(group)
  month: string; // YYYY-MM, inside the case tax year
  workPence: Pence; // positive whole pence, already the work portion
}

function categoryForReviewGroup(group: ReviewCostGroupId): ExpenseCategoryId;
function manualVanEligible(
  vehicles: readonly Vehicle[],
  currentYearMethods: readonly VehicleMethod[],
): boolean;
function manualCostsFromAnswers(answers: readonly Answer[]): readonly ManualCostItem[];
function manualCostTotal(items: readonly ManualCostItem[]): Pence;
function validateManualCostAnswer(
  answer: unknown,
  taxYear: string,
  vehicles: readonly Vehicle[],
  currentYearMethods: readonly VehicleMethod[],
): answer is Extract<Answer, { kind: "additional_expenses" }>;
```

Use `methodsFromAnswers(storedAnswers)` for **this year's** method, not permanent `MethodLock` rows. The latter constrain a change of method across years but do not prove which vehicle incurred a cost in this case. A manual `van` item is allowed only with exactly one known **van** and its current-year method `actuals`. If a later roster/method edit invalidates that condition, `caseFigureFrom` must refuse the figure explicitly until the item is corrected; it must neither claim under mileage nor silently drop the item.

## Review Focus

These five inputs are easy to miss. Each has an owning test below.

1. Two rapid add/change/delete actions: the latest whole-list answer wins, with no earlier network response restoring a removed item (Task 2).
2. A saved item whose month is outside the case tax year, whose group/category disagree, or whose amount is fractional/zero: the API rejects the entire answer (Task 1).
3. A `van` item followed by a second vehicle or a mileage decision: the authorised figure refuses until corrected, never double-claims the cost (Tasks 1 and 3).
4. A `food` or `travel_and_accommodation` item: both use `travel_and_subsistence` for tax, but return to the distinct group the customer picked (Tasks 1 and 4).
5. Search/filter hides the first outstanding merchant: Next clears the filter, opens the right group and merchant, then focuses a real control; Escape and reduced motion work (Task 5).

---

### Task 1: Manual-cost contract and validated write

**Files:**
- Create: `lib/expense-form/manual-costs.ts`, `lib/expense-form/manual-costs.test.ts`
- Modify: `lib/live-questions/types.ts`, `lib/live-questions/describe-answer.ts`, `lib/expense-form/types.ts`, `lib/expense-form/build.ts`, `components/dashboard/ExpenseCardView.tsx`, `app/api/dashboard/answers/route.ts`
- Test: `app/api/dashboard/answers/route.test.ts`, `lib/expense-form/build.test.ts`, `components/dashboard/ExpenseCardView.test.tsx`

**Interfaces:** Produces the `ManualCostItem` contract above and changes `Answer & {kind:"additional_expenses"}` to `items: readonly ManualCostItem[]`. `ExpenseForm` exposes `manualCosts: readonly ManualCostItem[]` so Tasks 2–5 need not hunt through the optional card's fields. Its existing `draftTotalPence` remains unchanged until Task 3.

- [ ] **Step 1: Write failing domain and route tests.** Assert nine display groups, exact category mapping (`food` and travel both map to `travel_and_subsistence`), positive/whole money, unique UUID ids, trimmed labels, tax-year month, item/total bounds, group/category agreement and the single-van-actuals rule. Exercise both session and token ownership branches with the same valid and invalid answer.

```ts
expect(categoryForReviewGroup("food")).toBe("travel_and_subsistence");
expect(categoryForReviewGroup("travel_and_accommodation")).toBe("travel_and_subsistence");
expect(validateManualCostAnswer(answerWith({ month: "2026-04" }), "2025/26", [], [])).toBe(false);
expect(validateManualCostAnswer(answerWith({ workPence: 0 }), "2025/26", [], [])).toBe(false);
expect(validateManualCostAnswer(answerWith({ group: "food", category: "materials" }), "2025/26", [], [])).toBe(false);
```

- [ ] **Step 2: Run the focused tests red.** Run `npm test -- lib/expense-form/manual-costs.test.ts app/api/dashboard/answers/route.test.ts`. Expect missing helper/shape failures, not fixture setup failures.
- [ ] **Step 3: Implement the pure contract, type and server check.** Validate static shape in `isValidAnswer`, then validate tax year and vehicle eligibility after ownership resolution and after reading the current case answers/vehicles, before `saveAnswer`. Keep the existing `answerScope` case-level treatment. Use `crypto.randomUUID()` in the browser, not a time-derived key. Set concrete non-tax limits (`MAX_MANUAL_ITEMS = 50`, `MAX_MANUAL_ITEM_PENCE = 100_000_000`, `MAX_MANUAL_TOTAL_PENCE = 100_000_000`) and mirror them in the control. Refresh `describeAnswer` and `buildExpenseForm`'s saved item projection. Update the existing rows control enough that it compiles and saves the new shape; Task 2 replaces its presentation.

```ts
const manualCosts = manualCostsFromAnswers(input.answers);
const items = manualCosts.map((item) => ({ ...item }));
// In the route, after ownership, current-year answers and vehicles are known:
if (answer.kind === "additional_expenses" &&
    !validateManualCostAnswer(answer, taxYear, ownedVehicles,
      methodsFromAnswers(storedAnswers))) {
  return NextResponse.json({ error: "bad_request" }, { status: 400 });
}
```

- [ ] **Step 4: Run focused tests green, then `npm run typecheck`, `npm test`, `npm run lint`.** Fix every new fixture using the exact new item shape; do not add a legacy fallback. Confirm both ownership tests pass.
- [ ] **Step 5: Commit** `feat: validate saved manual work costs` after green gates.

### Task 2: HTML four-field form and added-cost register

**Files:**
- Create: `components/dashboard/ManualCostsControl.tsx`, `components/dashboard/ManualCostsControl.test.tsx`
- Modify: `components/dashboard/ExpenseCardView.tsx`, `components/dashboard/ExpenseFormPage.tsx`, `lib/expense-form/copy.ts`
- Test: `components/dashboard/ExpenseFormPage.test.tsx`

**Interfaces:** Consumes `ExpenseForm.manualCosts`, `ManualCostItem`, the group list and `categoryForReviewGroup`. Produces `onJumpToManualCost(id: string): void` for Task 5. `ExpenseFormPage.post` returns `Promise<boolean>` so this control can clear a draft only on success; ordinary field saves may ignore that return value. `ManualCostsControl` receives `onSave(answer): Promise<boolean>` and `onSaved(items): void`; the latter updates the control's saved-list baseline only after a successful response.

- [ ] **Step 1: Write failing interaction tests.** Add with description/group/month/amount, assert the posted whole-list answer; change only a saved item's group; delete it; sort the register by name/group/month/amount; reject blank/zero/fractional/out-of-year fields; retain input and announce an API failure. Use a deferred fetch promise to prove a second action is disabled until the first list write settles.

```tsx
await user.type(screen.getByLabelText("What was it?"), "Public liability insurance");
await user.selectOptions(screen.getByLabelText("Which group?"), "professional_fees");
await user.selectOptions(screen.getByLabelText("When?"), "2025-09");
await user.type(screen.getByLabelText("How much?"), "120.00");
await user.click(screen.getByRole("button", { name: "Add cost" }));
expect(savedAnswer.items[0]).toMatchObject({
  group: "professional_fees", category: "professional_fees",
  month: "2025-09", workPence: 12000,
});
```

- [ ] **Step 2: Run `npm test -- components/dashboard/ManualCostsControl.test.tsx` red.** The failure must be the missing control/behaviour.
- [ ] **Step 3: Build the control with shadcn `Input`, `Select`, `Button` and `Table`.** Render the HTML's four fields and sortable register; select values have `items` on `Select.Root` when their labels differ. Use one in-flight save at a time: derive the next answer from the latest local saved list, disable mutations until its POST finishes, preserve the proposed draft on failure, and re-seed only from the fresh form returned after success. No accountant-review footer. Keep “Anything else?” home-working fields reachable in the existing card; avoid rendering two manual-cost controls.

```ts
async function save(next: readonly ManualCostItem[]): Promise<boolean> {
  if (saving) return false;
  setSaving(true);
  const ok = await onSave({ questionId: "additional_expenses", kind: "additional_expenses", items: next });
  setSaving(false);
  if (ok) onSaved(next);
  return ok;
}
```

- [ ] **Step 4: Run focused tests, `npm run typecheck`, `npm test`, `npm run lint`.** Check the page still renders the home-working toggle and its saved hours. Verify both ownership payloads use the same POST path.
- [ ] **Step 5: Commit** `feat: add reference manual-cost form and register` after green gates.

### Task 3: One saved cost, one tax-figure component

**Files:**
- Modify: `lib/recompute/expenses.ts`, `lib/recompute/recompute.ts`, `lib/recompute/types.ts`, `lib/recompute/authorization-store.ts`, `lib/expense-form/build.ts`, `lib/expense-form/types.ts`, `components/dashboard/AuthorizationSummary.tsx`
- Test: `lib/recompute/expenses.test.ts`, `lib/recompute/recompute.test.ts`, `lib/recompute/case-figures.test.ts`, `lib/recompute/authorization-store.test.ts`, `components/dashboard/AuthorizationSummary.test.tsx`

**Interfaces:** Consumes `manualCostsFromAnswers` and `manualCostTotal`. Produces `ExpenseComponents.manualCostsPence`, adds it once to `ExpenseComponents.totalPence`/box 20, and includes it in `ExpenseForm.draftTotalPence`. Adds a named `RecomputeRefusal` for an invalidated manual van cost; Task 6 must give it customer-facing copy.

- [ ] **Step 1: Write failing money-path tests.** A £120 manual item increases box 20 by £120, appears once in the expense component and authorisation summary, and changes second-check inputs through the existing total. Changing its group leaves the money unchanged; deleting it reverses the change. Add a scenario where a previously valid van item is followed by a second vehicle/mileage answer; expect an explicit refusal, never an unchanged or silently reduced figure.

```ts
expect(withManual.result.expenses.manualCostsPence).toBe(12_000);
expect(withManual.result.expenses.totalPence - without.result.expenses.totalPence).toBe(12_000);
expect(withManual.result.boxes.box20 - without.result.boxes.box20).toBe(120);
expect(withManual.result.expenses.confirmedClaimsPence).toBe(without.result.expenses.confirmedClaimsPence);
```

- [ ] **Step 2: Run focused recompute and authorisation tests red.** Run `npm test -- lib/recompute/expenses.test.ts lib/recompute/case-figures.test.ts components/dashboard/AuthorizationSummary.test.tsx`.
- [ ] **Step 3: Wire the component through the one figure pipeline.** Add `manualCostsPence` to `ExpenseComponents` and the box-20 sum in `computeExpenseComponents`; make `recompute` refuse an invalidated van item before building a result. Update `buildExpenseForm` to add manual costs to its draft total exactly once, keeping `heldTotalPence` separate. `AuthorizationSummary` needs a labelled, expandable “Added by you” row with the saved descriptions/months/group and customer-assertion provenance, so its visible parts still reconcile to box 20. The authorisation store already snapshots `result.expenses`; extend its type/tests, not a second calculation.

```ts
const manualCostsPence = manualCostTotal(manualCostsFromAnswers(answers));
const totalPence = confirmedClaimsPence + manualCostsPence +
  confirmedCisMaterialsPence + missingVehiclePence + vanPurchasePence +
  (mileagePence ?? 0) + (useOfHomePence ?? 0);
```

- [ ] **Step 4: Run focused tests, `npm run typecheck`, `npm test`, `npm run lint`.** Inspect all `ExpenseComponents` fixtures and every result presenter; a new component must not make an older summary silently omit money.
- [ ] **Step 5: Commit** `feat: include manual work costs in authorised figures` after green gates.

### Task 4: Nine reference groups and compact merchant rows

**Files:**
- Create: `lib/expense-form/review-groups.ts`, `lib/expense-form/review-groups.test.ts`
- Modify: `components/dashboard/ExpenseFormPage.tsx`, `components/dashboard/CategoryCardGroup.tsx`, `components/dashboard/ExpenseCardView.tsx`
- Test: `components/dashboard/CategoryCardGroup.test.tsx`, `components/dashboard/ExpenseCardView.test.tsx`, `components/dashboard/ExpenseFormPage.test.tsx`

**Interfaces:** `reviewGroups(form): readonly { id: ReviewCostGroupId; title: string; cards: readonly ExpenseCard[]; manualCosts: readonly ManualCostItem[] }[]`. The review uses these groups; non-review presentations retain their current grouping and field logic. Each group gets a stable DOM id and an `open` control used by Task 5 navigation.

- [ ] **Step 1: Write failing grouping and render tests.** Tools and materials split despite their shared `presentationCategory`; food and travel remain distinct despite their shared tax category; professional-fee cards and manually added entries share one display group. Assert category header merchant count, found/count/wait amounts, adjacent help tooltip, compact merchant metadata and disclosure. A saved sibling must remain mounted/open when another merchant moves to Excluded.

```ts
expect(reviewGroupForCard(toolsCard)).toBe("tools_and_equipment");
expect(reviewGroupForCard(materialsCard)).toBe("materials");
expect(reviewGroupForCard(foodCard)).toBe("food");
expect(reviewGroupForCard(travelCard)).toBe("travel_and_accommodation");
expect(screen.getByRole("button", { name: /Tools & equipment.*counted/ })).toBeVisible();
```

- [ ] **Step 2: Run `npm test -- lib/expense-form/review-groups.test.ts components/dashboard/CategoryCardGroup.test.tsx` red.** Confirm the new mapping/header expectations fail.
- [ ] **Step 3: Implement the review-only mapping and responsive rows.** Map by `claimCategory` first, using `presentationCategory` only to split travel/food; leave the claim taxonomy untouched. Render a real row header (name, payment count, source badge, status, found/counted figures) around the existing card controls and editable `TransactionLedger`. Keep `CategoryCardGroup` and `MerchantSection` element identity stable; do not conditional-return a bare card when one merchant remains. Use `Collapsible` for groups/merchants and an adjacent `Tooltip` for help; do not nest buttons. Added items render a labelled row in their chosen group with their saved month and amount.

```ts
function reviewGroupForCard(card: ExpenseCard): ReviewCostGroupId {
  if (card.claimCategory === "travel_and_subsistence")
    return card.presentationCategory === "subsistence" ? "food" : "travel_and_accommodation";
  return REVIEW_GROUP_FOR_CATEGORY[card.claimCategory];
}

const REVIEW_GROUP_FOR_CATEGORY: Record<ExpenseCategoryId, ReviewCostGroupId> = {
  tools_and_equipment: "tools_and_equipment",
  materials: "materials",
  motor_and_fuel: "van",
  protective_clothing: "protective_clothing",
  phone_and_internet: "phone_and_internet",
  travel_and_subsistence: "travel_and_accommodation",
  professional_fees: "professional_fees",
  use_of_home: "other", // reached through its hours question, not a merchant group
  other: "other",
};
```

- [ ] **Step 4: Run focused tests, `npm run typecheck`, `npm test`, `npm run lint`.** Check the excluded correction controls still work and no payment loses its statement opener.
- [ ] **Step 5: Commit** `feat: port Questions group and merchant layout` after green gates.

### Task 5: Detailed rail, filters and exact-item navigation

**Files:**
- Create: `lib/expense-form/review-totals.ts`, `lib/expense-form/review-totals.test.ts`, `components/dashboard/ReviewSummaryRail.tsx`, `components/dashboard/ReviewSummaryRail.test.tsx`
- Modify: `components/dashboard/ExpenseFormPage.tsx`, `components/dashboard/CategoryCardGroup.tsx`
- Test: `components/dashboard/ExpenseFormPage.test.tsx`

**Interfaces:** `reviewTotals(form, ledgerRows, vanPurchasePence): { foundPence; countedPence; waitingPence; leftOutPence; bands; sortedCount; totalCount }`. Each band carries its own `readonly {groupId, merchantId, label, pence}[]`; the bar and popover consume the same array. The existing route-level van-purchase figure is included once. `ExpenseFormPage.revealCard(cardId)` clears filters, opens group/merchant, scrolls and focuses after React has rendered it.

- [ ] **Step 1: Write failing pure and UI tests.** Construct a case with a fully counted card, a partly counted card, an unanswered card, an excluded payment and an added item. Assert the three bands partition actual found spending, each popover's rows sum to its band, manual cost appears only in Counted, and an unquantified hold is labelled without inventing £0. Test search/filter counts, empty state, Next through a hidden card, group index, Confirm with runner questions, Escape and reduced motion.

```ts
const totals = reviewTotals(form, ledgerRows, vanPurchasePence);
expect(totals.bands.reduce((sum, band) => sum + band.pence, 0))
  .toBe(totals.foundPence);
for (const band of totals.bands)
  expect(band.rows.reduce((sum, row) => sum + row.pence, 0)).toBe(band.pence);
```

- [ ] **Step 2: Run `npm test -- lib/expense-form/review-totals.test.ts components/dashboard/ReviewSummaryRail.test.tsx` red.** The new projection and rail should be missing.
- [ ] **Step 3: Implement one projection and its shadcn rail.** The `Popover` on every band is operable by hover/click/focus/touch, has group-and-merchant rows, stays within the viewport and closes on Escape. Make the visible bar and legend read the same `bands` array. Derive progress from answerable cards, excluding optional “Anything else?” and distinguishing runner questions. Next and index navigation clear filters, open the destination and focus its disclosure/first field; respect `prefers-reduced-motion`. Do not scroll to a closed or filtered-out ancestor.

```ts
const motion = window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ? "auto" : "smooth";
setReviewFilter("all");
setReviewSearch("");
setRequestedFocusCardId(cardId);
// A layout effect after the filtered card mounts opens it, scrolls and focuses.
```

- [ ] **Step 4: Run focused tests, `npm run typecheck`, `npm test`, `npm run lint`.** Inspect keyboard semantics of the filter chips, Popover triggers and nested disclosures.
- [ ] **Step 5: Commit** `feat: add Questions breakdown and navigation` after green gates.

### Task 6: Route agreement, browser review and project documentation

**Files:**
- Modify: `app/dashboard/questions/page.tsx`, `app/upload/[token]/questions/page.tsx`, `components/dashboard/ExpenseFormPage.tsx`, `components/dashboard/AuthorizationSummary.tsx`, `lib/expense-form/copy.ts`, `.claude/rules/expense-pipeline.md`
- Test: `app/dashboard/questions/page.test.tsx`, `app/upload/[token]/questions/page.test.tsx`, `components/dashboard/ExpenseFormPage.test.tsx`

**Interfaces:** Both routes supply the same review props and render the same new UI. Add any route-level answer/vehicle facts needed for manual-cost selection without using client-provided ownership data. A new recompute refusal gets truthful customer copy on dashboard and token surfaces and returns 409 from authorisation.

- [ ] **Step 1: Write failing route tests.** Both ownership routes show the same group order and manual amount; a saved added cost changes the review total and the all-answered authorisation total identically; the runner remainder still renders below the cards; a refused manual van cost produces a clear correction route and no authorise control. Assert that no fixture contractor or invented statement count leaks onto either page.

```tsx
expect(dashboard.getByText("Added by you")).toBeVisible();
expect(tokenPage.getByText("Added by you")).toBeVisible();
expect(dashboard.getByText("£120.00")).toBeVisible();
expect(tokenPage.getByText("£120.00")).toBeVisible();
```

- [ ] **Step 2: Run `npm test -- app/dashboard/questions/page.test.tsx 'app/upload/[token]/questions/page.test.tsx'` red.** Confirm the missing route agreement/copy is the failure.
- [ ] **Step 3: Finish route wiring and update the live rule.** Keep `deriveReviewSurface` as the shared derivation. Pass any added vehicle-method facts from each server route consistently; keep `StatementOpenerProvider`, coverage and CIS surfaces in their existing real-data positions. Remove the old “reviewed by an accountant” and record-only copy, and update `.claude/rules/expense-pipeline.md` with Gabriel's 25 September decision and the one-van-actuals boundary. Ensure Confirm never implies all return questions are done while `runnerQuestions` remain.

```tsx
<ExpenseFormPage
  ownership={ownership}
  form={surface.expenseForm}
  ledgerRows={ledgerRows}
  presentation="review"
  // Vehicle eligibility is derived from this case's saved roster/method answers.
  manualVanEligible={manualVanEligible(
    knownVehicles,
    methodsFromAnswers(surface.scopedAnswers),
  )}
/>
```

- [ ] **Step 4: Verify the full change.** Run `npm run typecheck`, `npm test`, `npm run lint`, `npm run build`, then `npm run preview` because the answer route/recompute run in the Worker. Start `npm run dev -- --port 3017` from this worktree and leave it running. In a real browser, check desktop and phone widths, search/filter/Next, nested disclosures, source-document links, manual add/change/delete, counted/waiting/left-out popovers, keyboard focus/Escape and reduced motion on both routes. Record the dev URL and any data/auth prerequisites needed for Gabriel's review.
- [ ] **Step 5: Commit** `feat: complete Questions reference integration` after green tests and lint. Give Gabriel the live URL and a concise change summary; wait for his satisfaction before creating a PR.

## Plan Self-Review

- Spec coverage: page hierarchy, nine groups, merchant disclosures, source links, filters, exact-item navigation, detailed rail, added-cost register, recompute, authorisation, both routes, validation, error recovery, mobile and keyboard checks all map to Tasks 1–6.
- The five Review Focus cases each have an explicit owning test in Tasks 1–5.
- No production migration, new tax rate/category, replacement Documents flow or premature PR is included.
- The worktree already exists; execution begins with Task 1, not another checkout or branch.
