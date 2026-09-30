# Questions reference follow-ups

**Date:** 2026-09-29

**Status:** approved in conversation for specification review

**Reference:** `/Users/gabriel.guerin/Downloads/Check Your Work Costs.html`

## Outcome

Bring the remaining merchant controls, cost summaries, source labels, excluded-spend explanations, statement coverage, and CIS income summary from Rich and Gabriel's approved HTML into the existing one-page Questions review. A customer should be able to decide how much of each merchant's spending was for work, inspect the underlying payments, and understand exactly how those decisions change the counted amount. The dashboard and private-link Questions routes must show the same expense decisions and figures.

This design changes presentation and the review data needed to support it. It does not change tax allowability rules, invent a deduction for an unanswered item, or treat a customer's **All personal** choice as an AI exclusion. The existing Questions worktree remains the implementation branch. Open a pull request only after Gabriel has reviewed the live result and confirmed satisfaction.

## Decisions agreed with Gabriel

- Keep the one-page Questions review and use shadcn components in the existing `base-nova`/Tailwind design system.
- For an ordinary merchant, use **All work**, **Some work**, **All personal**. Travel and Food continue to use individual payment ticks; Van continues to use **Van** and **Other**. Existing category-specific questions remain where they are required.
- **Some work** uses a single percentage for the merchant, never a money amount or separate percentages per payment. An existing saved percentage takes precedence over any suggestion.
- Reuse the monthly statement coverage strip already in the app. Add it to dashboard Questions; private-link Questions already renders it through `ParseProgressList`. Do not replace the earlier steps' coverage display or introduce another coverage design.
- Show a read-only gross/CIS/net summary while retaining the private-link CIS correction form.
- Use the app's saved-answer and per-payment calculation rules as the authority for every displayed total.

## Merchant card

In the compact Questions review, put the merchant name, payment count, provenance badges, work decision, category selector, found amount, and counted amount in one coherent header area. The layout may use multiple rows at narrow widths, but the answer controls remain visible without opening the payment disclosure. The labeled **View payments** button stays below the merchant controls and toggles only the payment table. Keep keyboard order and label associations logical when the layout wraps. Use shadcn `RadioGroup`, `Select`, `Button`, and `Collapsible` primitives already installed.

Selecting **Some work** for a merchant with no prior share suggests **50%**, shows shortcuts for **25%**, **50%**, **75%**, and **90%**, and opens that merchant's payment list so the customer can untick a wholly personal payment. Selecting a shortcut changes the same percentage field and follows the existing save path; it must not create a second form of answer. A saved share, including a previously entered non-shortcut value, remains intact on load or when returning to Some work. Selecting All work or All personal hides the percentage input. The existing exceptions for Van, Food, and Travel keep their own decision logic. Payment selections and the one merchant percentage continue to feed the same penny-rounding calculation; the counted amount updates when either changes.

The merchant source badge must say **Bank**, **Card**, or show both **Bank** and **Card** when its payments came from both document families. Derive this from the recorded `sourceType` for the source files addressed by the merchant's lines, never from a filename. A card with no usable source metadata retains a neutral **Statement** or **Your answers** label rather than guessing. Preserve clickable source documents and their existing ownership checks.

## Group and rail totals

Derive a review-group summary once from the same `ExpenseForm` cards, manual costs, and payment dispositions that already drive the compact page. Its **found** amount is statement spend assigned to that group plus saved manual costs in it; its **counted** amount is the confirmed amount plus those manual costs. An eligible outright van purchase is added to both found and counted in the Van group, from the same `vanPurchasePence` already named in the rail. A moved merchant contributes to its current group, once. Headings and sidebar links consume this shared summary rather than separately reducing cards. Show **£X counted of £Y found** in both places; group headings may also retain the merchant count and amount still waiting. An allowance without corresponding found spending remains named only in the overall rail, not forced into a group ratio.

Show a counted percentage where found is positive and counted does not exceed found. Match the HTML's conservative display rule: round to a whole percent, show **under 1%** for a positive share below 1%, and show **99%** rather than 100% when a nonzero remainder still exists. Show 0% for no counted amount. Omit the percentage when found is zero or a separately calculated allowance makes the ratio inapplicable. Use integer pence for all totals and the existing pound formatter for labels. Do not combine the held and confirmed tax figures or use the rail's general `leftOutPence` as the AI-excluded section total; that value also contains personal portions of otherwise included merchants.

## AI-excluded section

Keep AI-origin exclusions separate from a customer's All personal decisions. Add a dedicated **Clothing that is not workwear** reason group with the HTML's guidance: ordinary clothes and trainers do not count; safety boots, hard hats, gloves, hi-vis, and overalls can count even when bought from an ordinary shop. Food and shopping, never allowable, other personal spending, could-not-place, and cash-withdrawal groups remain available as their reasons warrant. Every group presents a reason and the existing individual-payment correction path. A payment initially excluded by the AI counts only after the customer explicitly puts that payment back and chooses its cost group.

Record a structured personal-spend reason such as `food_shopping`, `ordinary_clothing`, or `other` in the classifier result and carry it through to the review card. This reason controls only the explanation and grouping, never tax eligibility. Do not infer ordinary clothing by parsing model prose or a merchant filename. An older or unrecognized personal reason falls into **Other personal spending**, with its correction path still available. The existing deny-list outcome retains precedence over personal classification.

The excluded heading shows the remaining overall amount **left out** and, when applicable, the number and value of individual payments **put back**. Compute these from the original AI-excluded payment identities and their current confirmed dispositions: a payment leaves the left-out amount and enters its selected work group exactly once when its correction and any category-specific follow-up are complete. A pending correction still reads as left out here until it is claimable. Keep the original merchant visible under its AI reason even after its payments are corrected, so the customer can see which payments were left out and which were put back. Its corrected payments can also appear in the destination cost group; this is two views of one payment, not two counted expenses. A customer's own All personal selection stays only in its original cost group.

Extend the opt-in development preview (currently `?excluded=1`) with fictional examples for the HTML's clothing case and the app's other excluded reasons that the HTML fixture lacks: other personal spending, could-not-place, and cash withdrawal. Keep test fixtures out of real customer data and ensure any displayed source links open a real fixture document.

## Added costs

Remove sort state, clickable sort-header buttons, and `aria-sort` from the **Costs you have added** shadcn table. Render saved entries in their saved order. Keep its column headings, group selector, jump link, remove action, and total. Adding, moving, and deleting a cost still use the existing saved-answer flow and update the shared group summary immediately.

## Coverage and CIS income

Use the existing `StatementCoverage` component and `statementCoverage` calculation on Questions. The private-link route already displays this component through `ParseProgressList`; mount the same component on dashboard Questions with the selected case's statement metadata. Coverage remains based on reconciled/read statement periods, not filenames or the presence of a merchant payment. Reuse the component's existing month labels, bank/card rows, file details, and responsive behavior. Do not mount a second coverage card on the private-link route.

The dashboard mount opens files with the existing session ownership proof and server-resolved batch/index address. The private-link mount keeps its token-scoped file reference. Neither route sends a storage path to the browser; the existing document URL route continues to enforce ownership and audit logging. If no read period exists, the coverage component uses its existing unavailable/empty behavior rather than claiming a month is covered.

Render a shared read-only CIS figures component on both Questions routes above the cost groups. It shows **Gross from checked CIS statements**, **CIS tax deducted**, and **Net received** (`gross − deducted`), all formatted in pounds. Before confirmation it uses the reconciled CIS draft. After a customer corrects and confirms that draft, it uses the confirmation for the current evidence version, so the summary and correction form agree after a reload. New CIS evidence invalidates the old confirmation, just as it does today. Show a processing or unavailable message instead of zero figures when the draft is not ready; report failed CIS files alongside available figures. Label the figures as CIS-statement figures so they are not mistaken for all declared business income. Keep `CisTaxReview` available on the private-link route for corrections and the existing Questions flow for other income.

## Data boundaries

- `lib/expense-form` owns pure group, exclusion, and percentage display projections. Components consume those projections; they do not reimplement tax arithmetic.
- The categorizer supplies a structured personal-spend reason through its existing outcome path. The reason is metadata for review, not a new tax category or an automatic claim.
- The case-proposal/file metadata boundary exposes source-family data aligned with each line's `sourceFileIndex`. It must not use filename patterns to invent provenance.
- The shared statement coverage UI accepts the existing verified ownership shapes and appropriate file addresses. The dashboard and token routes provide data, not separate copies of the strip.
- The CIS review reader exposes figures that match the current evidence version's saved confirmation when one exists. The read-only summary and editable correction form use that same projection.

## Verification and acceptance

1. On both Questions routes, changing All work/Some work/All personal, a merchant percentage, a shortcut, or a payment tick updates the merchant, group, sidebar, and overall counted figures without a mismatch after refresh. Selecting Some work opens its payments and suggests 50% only when no saved share exists.
2. At desktop and mobile widths, work choices and category are visually associated with their merchant and totals, while the payment disclosure remains separately labeled and keyboard operable.
3. Bank-only, card-only, mixed, and unknown-provenance merchants show the correct badge treatment. Source links still open only documents the viewer owns.
4. The added-cost table has plain headings and stable saved order; its edits still update group totals.
5. AI-excluded clothing has its own guidance; the opt-in preview also exercises food, never allowable, other personal, could-not-place, and cash-withdrawal reasons. An AI-excluded payment can be put back individually; its remaining left-out amount and rescued count update without double-counting. A customer-selected All personal merchant remains in its ordinary group.
6. Dashboard Questions shows the existing statement coverage card; private-link Questions shows it once. Missing periods and inaccessible files retain truthful states. The read-only CIS summary displays gross, deducted, and derived net from current evidence or saved correction; waiting and unavailable states do not show invented figures.
7. Run focused component/domain/route tests, then the repo's required test, lint, typecheck, and build checks. Check the live Questions preview in a browser, including the opt-in excluded fixture and a narrow viewport. Keep the development server available for Gabriel's review.
