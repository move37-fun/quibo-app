# Return Calculation Breakdown Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Include the purchased calculation's full explanation in a readable PDF appendix and make the calculated refund the return card's primary visual focus.

**Architecture:** Save the existing Form-page explanation alongside the immutable purchase figures, include it in the preflight digest, and render that saved explanation in the PDF and purchased Form page. Keep historical snapshot digests and artifacts compatible. Change the offer card independently of the purchase pipeline.

**Tech Stack:** Next.js 16, React 19, strict TypeScript, Vitest, Supabase PostgreSQL, `@libpdf/core`, Tailwind v4 and Base UI shadcn components; Cloudflare Workers via OpenNext.

**Spec:** [Saved calculation breakdown design](../specs/2026-10-08-return-calculation-breakdown-design.md). Additional user requirement: remove the after-fee refund panel and display the calculated refund more prominently and larger than the £99 fee.

## Global Constraints

- Keep official SA100 and SA103S pages and sign-off gates unchanged. Appendix pages follow the official forms; SA110 remains gated off.
- Use `{ version: 1, rows: FormCalculationRow[] }` as the breakdown envelope; persist it in nullable `calculation_breakdown` JSONB.
- New purchases require valid server-generated detail; historical null records remain supported without a backfill.
- Preserve the exact existing digest for snapshots without a breakdown.
- Freeze the explanation before charging; ownership, successful-payment entitlement and consent gates remain enforced.
- No new tax rules, prices, identity collection, dependencies or questionnaires. Preserve monetary precision and existing rounding explanations.
- Use American identifiers, British customer copy, semantic colour tokens and no em dashes in UI copy.
- Work in the existing isolated worktree `/private/tmp/quibo-form-consent`; preserve the original checkout's unfinished changes. Inspect branch status and PR state before execution. Deliver through a PR to `develop`; do not merge or deploy.
- Every implementation commit requires passing tests and lint. Stage exact task files, never another worker's files.

## Review Focus

- A source-detail change with unchanged totals must invalidate preflight; covered in Tasks 1 and 3.
- A malformed present snapshot must refuse recovery, while historical null remains supported; covered in Task 2.
- A single source paragraph longer than a page must print completely without overlapping headers or footers; covered in Task 4.
- A negative refund, zero expenses or blank capital allowance must retain its meaning; covered in Tasks 4 and 5.
- A later document edit must not change a purchased explanation or trigger another charge; covered in Tasks 3 and 5.

## File Responsibilities

| File | Responsibility |
| --- | --- |
| `components/upload/ReturnOfferDetails.tsx` | Refund-first offer styling; remove after-fee panel |
| `lib/filing/calculation-breakdown.ts` (new) | Versioned envelope, validation and server-side explanation assembly |
| `lib/filing/snapshot-from-case-figure.ts` | Include detail in the preflight snapshot |
| `lib/filing/prepared-artifact-digest.ts` | Fingerprint detail without changing historical digests |
| `lib/recompute/authorization-store.ts` | Persist and read validated immutable detail |
| `supabase/migrations/20261008130000_return_calculation_breakdown.sql` (new) | Add nullable snapshot column; choose a later timestamp if this name conflicts |
| `app/api/dashboard/authorize/route.ts` | Use identical detail for digest comparison and authorization insert |
| `lib/filing/calculation-report.ts` | Build semantic appendix blocks from saved rows or historical totals |
| `lib/filing/calculation-appendix-pdf.ts` (new) | Wrap and paginate appendix blocks using existing PDF library |
| `lib/filing/sa103s-pdf.ts` | Append rendered breakdown after the existing official forms |
| `app/api/prepared-return/route.ts` | Pass saved detail to the renderer, preserving entitlement and recovery |
| `lib/filing/paid-return.ts` | Return the saved detailed rows on paid Form pages |
| `app/dev/return-preview/fixture.ts`, `app/dev/return-preview/pdf/route.ts` | Exercise the real breakdown renderer using local sample data |
| `.claude/rules/filing.md` | Record snapshot compatibility and migration deployment order |

Tests live beside their modules. Do not restructure the large API routes beyond extracting the focused breakdown helper.

### Task 1: Define and fingerprint the saved breakdown

**Files:** Create `lib/filing/calculation-breakdown.ts`, `lib/filing/calculation-breakdown.test.ts`, `lib/filing/snapshot-from-case-figure.test.ts`, `lib/filing/prepared-artifact-digest.test.ts`. Modify `lib/filing/snapshot-from-case-figure.ts`, `lib/filing/prepared-artifact-digest.ts`, and the `AuthorizedFigures` interface in `lib/recompute/authorization-store.ts`.

**Interfaces:**
- Produce `CalculationBreakdown = { version: 1; rows: readonly FormCalculationRow[] }`.
- Produce `buildCalculationBreakdown(result: RecomputeResult, region: TaxRegion, taxYear: string, answers: readonly Answer[], applied: AppliedAnswers): CalculationBreakdown`, using `formCalculationExplanation` once.
- Produce `parseCalculationBreakdown(value: unknown): CalculationBreakdown | null`; null here means invalid input, not historical absence. Store callers handle database null separately.
- Extend `AuthorizedFigures.calculationBreakdown?: CalculationBreakdown`.
- Existing `snapshotFromCaseFigure(load: LoadedCaseFigure): AuthorizedFigures | null` and `preparedArtifactDigest(figure: AuthorizedFigures): Promise<string>` retain their signatures.

- [x] **Write failing tests.** Use existing realistic `form-calculation-explanation.test.ts` fixtures to exercise mixed-use, exclusion, category totals and tax rows. Assert `buildCalculationBreakdown(...).rows` equals `formCalculationExplanation(...)` on identical inputs. Assert `version === 1`. Reject unknown versions, empty rows, missing required strings, non-string inputs, invalid detail categories, unsafe or negative pence amounts and malformed optional arrays. Accept valid zero claims, optional absent detail and a negative refund result string. Validate every `FormCalculationRow` field that the renderer consumes.
- [x] **Pin digest behaviour with tests.** Capture a literal SHA-256 from the unchanged legacy implementation for a fixed historical fixture. Assert it remains identical without detail. Assert changing only a detail's `working` changes the digest while all boxes stay equal. Assert a valid envelope with different object property insertion order produces the same digest after normalization.

Core assertions (fixtures provide the inputs described above):

```ts
expect(breakdown.version).toBe(1);
expect(breakdown.rows).toEqual(formCalculationExplanation(result, region, taxYear, answers, applied));
expect(parseCalculationBreakdown({ version: 2, rows: breakdown.rows })).toBeNull();
expect(await preparedArtifactDigest(changedWorking)).not.toBe(await preparedArtifactDigest(original));
```
- [x] **Run tests and verify failure.** `rtk proxy npx vitest run lib/filing/calculation-breakdown.test.ts lib/filing/snapshot-from-case-figure.test.ts lib/filing/prepared-artifact-digest.test.ts` must fail on missing detail/exports, not fixture setup errors.
- [x] **Implement the interfaces.** Validate and normalize fields into deterministic key order. Generate preflight detail from `figure.result`, `figure.region`, `load.taxYear`, `load.scopedAnswers` and `figure.applied`. Add the envelope to the digest only when present, preserving the old serialization verbatim otherwise. Reject invalid present detail rather than omitting it.
- [x] **Verify and commit.** Run the task tests, existing explanation tests and `rtk proxy npm run lint`. Commit only these files as `feat: freeze calculation breakdown in return snapshots`.

### Task 2: Persist immutable detail with historical compatibility

**Files:** Modify `lib/recompute/authorization-store.ts`, `lib/recompute/authorization-store.test.ts`. Create the migration listed above. Read `.claude/rules/migrations.md` before writing SQL.

**Interfaces:** Extend `SaveAuthorizationInput.calculationBreakdown?: CalculationBreakdown`; `toRow` writes `calculation_breakdown`, and `latestForLead` returns validated `AuthorizedFigures` including detail. Existing method signatures remain unchanged.

- [x] **Write failing store tests.** Assert `toRow(input).calculation_breakdown` equals the version-1 envelope. Save and reload through memory and fake Supabase implementations and assert nested detail is preserved. Assert an explicit database null yields a valid legacy figure without detail. Assert unknown versions, malformed nested rows and a missing selected column refuse a stored figure rather than producing historical fallback. Assert Supabase selects `calculation_breakdown` and inserts no client-supplied identity.

```ts
expect(toRow(input).calculation_breakdown).toEqual(input.calculationBreakdown);
expect((await store.latestForLead(input.leadId))?.calculationBreakdown).toEqual(input.calculationBreakdown);
expect(await malformedStore.latestForLead(input.leadId)).toBeNull();
```
- [x] **Run and confirm failure.** `rtk proxy npx vitest run lib/recompute/authorization-store.test.ts` must fail at the new persistence/projection assertions.
- [x] **Implement persistence and migration.** Add a nullable JSONB column without default or backfill. Preserve append-only protection and existing RLS. Add a database check accepting SQL null or a version-1 object with a nonempty `rows` array; deeply validate rows in the application. Read null distinctly from invalid present JSON. Clone stored nested values in the memory stub so mutation of an input or returned object cannot mutate the frozen record; test both mutations.
- [x] **Verify and commit.** Run store and Task 1 tests, typecheck and lint. Commit as `feat: persist immutable return calculation detail`. Do not apply the migration to an external database as part of this task.

### Task 3: Bind preflight, purchase and recovery to the same detail

**Files:** Modify `app/api/dashboard/authorize/route.ts`, its `route.test.ts`, `app/api/prepared-return/route.test.ts`, and `lib/filing/snapshot-from-case-figure.test.ts` as needed.

**Interfaces:** Consume Task 1's `buildCalculationBreakdown(...)`. The same envelope must enter the expected digest and `SaveAuthorizationInput`. No HTTP input field for detail is introduced.

- [x] **Write failing route tests.** For token and session ownership, assert the saved authorization carries the exact server-generated detail used by preflight. Return a preflight digest for identical totals but different source working; expect `409 figure_changed`, no authorization insert and no charge. Post a forged breakdown in the request and assert it never enters the saved envelope. Change live documents after authorization and assert recovery reads only the frozen authorization, preserving the stored working and financials.

```ts
expect(response.status).toBe(409);
expect(await response.json()).toMatchObject({ error: 'figure_changed' });
expect(saveAuthorization).not.toHaveBeenCalled();
expect(chargeFilingFee).not.toHaveBeenCalled();
```
- [x] **Run and confirm failure.** `rtk proxy npx vitest run app/api/dashboard/authorize/route.test.ts app/api/prepared-return/route.test.ts lib/filing/snapshot-from-case-figure.test.ts` must fail at the new consistency assertions.
- [x] **Implement consistency.** Build one envelope from the route's current scoped result and applied claims, pass it to the expected digest and authorization insert, and retain existing revision checks surrounding preflight and insert. Reject new authorization if complete valid detail cannot be produced. Do not reconstruct historical paid detail from live case inputs.
- [x] **Verify and commit.** Run the route tests, declaration/setup-intent/retry suites affected by their mocks, typecheck and lint. Commit as `fix: bind purchased breakdown to prepared return preflight`.

### Task 4: Render the detailed appendix without losing content

**Files:** Modify `lib/filing/calculation-report.ts`, its tests, `lib/filing/sa103s-pdf.ts`, its tests. Create `lib/filing/calculation-appendix-pdf.ts` and its tests. Read the installed `@libpdf/core` documentation/types before adding rendering code.

**Interfaces:**
- Preserve `calculationReportLines(...)` for existing anonymous and historical callers.
- Export `CalculationReportBlock = { kind: 'heading' | 'paragraph'; text: string }`.
- Export `calculationReportBlocks(prepared: PreparedReturn, answers: readonly string[], snapshot: AuthorizedFigures): CalculationReportBlock[]`.
- Export `appendCalculationAppendix(pdf: PDF, blocks: readonly CalculationReportBlock[]): void`, using the installed library's `PDF` type.
- Extend `FillPdfOptions.calculationBlocks?: readonly CalculationReportBlock[]`; blocks take precedence over legacy `calculationLines` when present.

- [x] **Write failing content tests.** Check the version-1 output contains row inputs, formulas, results, destinations, category amounts, exact pre-rounding expense totals and every source detail, including excluded zero amounts and reasons. Check answer text occurs once and declared income stays labelled as declared. Ensure category totals and source detail are described as separate explanatory levels, not summed twice. For absent historical detail, assert the explicit copy `An item-level breakdown was not saved for this purchase.` and the existing saved box arithmetic. For negative overpayment, assert a balance due rather than a positive refund claim.

```ts
expect(blocks.map(block => block.text).join('\n')).toContain(excludedDetail.reason);
expect(legacyBlocks.map(block => block.text).join('\n')).toContain('An item-level breakdown was not saved for this purchase.');
```
- [x] **Write failing PDF tests.** Extract text from a representative pack and assert all breakdown sections follow the 11 official pages. Include a paragraph longer than a page and verify unique beginning, middle and ending markers survive. Assert continuation headers, page numbers, rounding text, penny precision and every excluded-source reason appear. Inspect recorded draw positions to assert no text overlaps the header/footer bounds. Check blank capital allowances remain blank on the official forms.
- [x] **Run and confirm failure.** `rtk proxy npx vitest run lib/filing/calculation-report.test.ts lib/filing/calculation-appendix-pdf.test.ts lib/filing/sa103s-pdf.test.ts` must fail on missing blocks/rendering.
- [x] **Implement report blocks and rendering.** Heading copy is `For your records: calculation breakdown`; introductory copy instructs customers to keep this section and states HMRC determines the final repayment. Use 11-point body text, 14-point section headings, 46-point side margins, a reserved header and footer, and a page-local `Calculation breakdown · page N` footer with supported font glyphs. Wrap to measured font width, split long paragraphs across pages and repeat the appendix header; keep headings with at least the first body line. Normalize unsupported formula symbols to supported equivalents without changing values. Retain the legacy appendix path for anonymous callers.
- [x] **Verify and commit.** Run these tests, the existing official-form regression tests, typecheck and lint. Commit as `feat: print readable saved calculation breakdown`.

### Task 5: Connect paid downloads, purchased pages and preview

**Files:** Modify `app/api/prepared-return/route.ts`, its tests, `lib/filing/paid-return.ts`, `lib/filing/paid-return.test.ts`, `app/dev/return-preview/fixture.ts`, `app/dev/return-preview/pdf/route.ts`, preview tests, `.claude/rules/filing.md`. Verify both paid-page mounters in `app/dashboard/return/page.tsx` and `app/upload/[token]/return/page.tsx`; change them only if needed.

**Interfaces:** `authorizedCalculationRows(snapshot: AuthorizedFigures): FormCalculationRow[]` returns a defensive copy of saved rows when present, otherwise the current historical summary. Prepared-return and preview routes use `calculationReportBlocks(...)` via `calculationBlocks`.

- [x] **Write failing integration tests.** Both ownership paths print saved detail on new preflight, paid download and artifact recovery. Existing artifacts return unchanged without invoking live recompute. New detail changes invalidate a stale artifact digest. Paid pages display saved rows after live documents change. Historical-null records retain their literal legacy digest, valid artifact binding and explicitly limited fallback. Consent, unpaid refusal and failed ownership checks still prevent payment access or downloading as before.

```ts
expect(authorizedCalculationRows(purchased)).toEqual(purchased.calculationBreakdown?.rows);
expect(new Uint8Array(await response.arrayBuffer())).toEqual(existingArtifact.bytes);
expect(loadCaseFigure).not.toHaveBeenCalled(); // Paid artifact recovery fixture.
```
- [x] **Run and confirm failure.** Run paid-return, both return-page suites, prepared-return and dev-preview suites; the failure must show the missing saved-detail integration.
- [x] **Implement the connections and fixture.** Use saved report blocks in case-owned PDFs, saved rows in paid-page summaries, and a realistic local fixture carrying mixed-use, excluded and capital-allowance detail. Keep the preview free of real charges or case writes. Document migration-before-code deployment and historical fallback in filing rules. Keep answer summaries and immutable authorization bindings intact.
- [x] **Verify and commit.** Run the Task 5 suites and all filing tests, typecheck and lint. Commit as `feat: reuse purchased breakdown across return downloads`.

### Task 6: Make the refund the offer card's visual focus

**Files:** Modify `components/upload/ReturnOfferDetails.tsx`, `components/upload/ReturnCloseBody.test.tsx`; check `app/dev/return-preview/preview.test.tsx` for obsolete after-fee expectations. Read `.claude/rules/design-system.md` and applicable frontend instructions.

**Interfaces:** `ReturnOfferDetails({ refundPence, paid }: { refundPence: number; paid: boolean })` remains unchanged. Remove unused `QUIBO_FEE_AMOUNT` import and after-fee computation from this component.

- [x] **Update the existing behaviour assertion first.** Replace the `£2,401.00` net-refund expectation with assertions that `£2,500.00` and the separate `£99` fee remain, while the after-fee heading and `£2,401.00` are absent. Run `rtk proxy npx vitest run components/upload/ReturnCloseBody.test.tsx` and confirm the old component fails the absence assertion. Do not add tests that merely mirror Tailwind classes.

```ts
expect(screen.getByText('£2,500.00')).toBeTruthy();
expect(screen.getByText('£99')).toBeTruthy();
expect(screen.queryByText('Your calculated refund after the £99 fee')).toBeNull();
expect(screen.queryByText('£2,401.00')).toBeNull();
```
- [x] **Implement refund-first styling.** Remove the entire after-fee panel. Give the calculated refund the semantic amber highlighted surface and 5xl mobile/6xl desktop bold type, responsive sizing or wrapping as needed for large amounts. Display the £99 fee in a quieter adjacent block with 3xl type. Keep the refund qualification, fee terms, guarantee and pack benefits readable. Paid pages retain the prominent refund without an unpaid fee block.
- [x] **Verify real browser behaviour.** At 320, 768 and 1440 pixels, inspect unpaid and paid cards with zero, negative and large refunds. Check the computed refund font size exceeds the fee font size, the refund occupies the dominant highlighted area, no horizontal overflow occurs and partial/full consent still gates payment. Save screenshots. Run component tests and lint, then commit as `fix: make calculated refund the primary return offer`.

### Task 7: Verify the deliverable and prepare the PR

**Files:** Update `.claude/rules/filing.md` if verification exposes a deployment caveat. No unrelated refactors.

- [x] **Run the full checks.** `rtk proxy npm test -- --maxWorkers=4`, `rtk proxy npm run lint`, `rtk proxy npm run typecheck`, `rtk proxy npm run check:no-em-dash`, `rtk proxy npm run check:american-identifiers`, `rtk proxy npm run build`, and `rtk git diff --check`. Require exit code 0; report existing warnings separately.
- [x] **Verify the Cloudflare runtime.** Read deployment rules, run `npm run preview` on an unused port and confirm the new case-owned PDF path executes with local fixtures without actual Stripe charges. Preserve unrelated running preview processes.
- [x] **Inspect the rendered PDF.** Render representative appendix pages to images with available PDF tools and inspect header/footer bounds, long source names, continuation pages, heading hierarchy, monetary precision and official forms preceding the appendix. Check page text agrees with extracted assertions. Fix issues at their source and rerun affected checks.
- [x] **Obtain a branch review.** Use the execution method selected by Gabriel and the requesting-code-review skill. Review snapshot corruption, digest compatibility, revision races, no double counting, pagination and both ownership paths. Address findings and rerun relevant checks before the final commit.
- [x] **Prepare the PR.** Confirm the existing PR/branch state and either update the open branch PR or create the appropriate replacement PR targeting `develop`, preserving pushed history. Describe the final refund-first card and frozen detailed appendix, verification evidence, historical limitations and the required migration-before-deployment order. Do not merge, apply external migrations or deploy.

## Plan Self-Review

Spec coverage: immutable snapshots and versions (Tasks 1–2), purchase consistency and errors (Task 3), all appendix content and pagination (Task 4), historical recovery and paid-page consistency (Task 5), latest card request (Task 6), rollout and verification (Task 7). Interfaces and property names agree across tasks. Each Review Focus input has a concrete test or browser check. No runtime dependencies, authoritative tax figures or historical data backfills are introduced.

## Execution Review

Gabriel must review this plan and choose native or subagent-driven execution before implementation. Native execution is recommended because the snapshot, preflight and renderer tasks share contracts and are most easily kept consistent by one implementer, followed by an independent branch review.


## Execution evidence

Implemented natively on `fix/form-consent-pricing`, with one independent whole-branch review. Its three Important findings were reproduced with failing regressions and fixed: actual category subtotals and source grouping, balance-due semantics for negative figures, and explicit Unicode notation for unsupported PDF font characters. No runtime dependencies or tax rates changed.

Final verification: 5,643 tests passed, 22 skipped; typecheck, lint, copy/identifier checks, Next build and OpenNext build passed. Lint retains two existing warnings and two informational diagnostics. Real browser checks cover consent, reload, card replacement, paid download, no early Stripe loading and responsive refund hierarchy at 320/768/1024/1440px. The rendered pack has 11 official pages followed by three readable appendix pages for the sample. The additive migration was exercised in ephemeral PostgreSQL, including historical NULL and invalid-envelope refusal.

Runtime ruling: the production Cloudflare bundle passed local HTTP smoke checks, and a separate local Worker exercised the actual saved report and PDF renderer with the preview snapshot, including category subtotals and Unicode preservation. Real case-owned Cloudflare delivery was not exercised against external case data; ownership and artifact recovery are covered by route integration tests. No real charges, external migrations, merges or deployments were performed. Apply `20261008130000_return_calculation_breakdown.sql` before deploying new snapshot writers. Historical purchases retain their original artifact binding and explicitly limited summary.
