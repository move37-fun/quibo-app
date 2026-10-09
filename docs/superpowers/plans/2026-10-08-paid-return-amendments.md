# Paid Return Amendments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans for the already selected Native execution method. Implement task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let paid customers amend answers and download explicitly confirmed versions for the same tax year without another charge, preserving the original return.

**Architecture:** Keep the original authorization immutable and explicitly bind it to its successful payment. Store drafts and published revision snapshots separately. Reuse the existing Questions UI, server calculation, declaration wording, private PDF storage and ownership proofs; revision publication has no billing dependency.

**Tech Stack:** Next.js 16, React 19, strict TypeScript, Supabase/PostgreSQL, Vitest, Playwright, Cloudflare/OpenNext. Existing Base UI components and Tailwind v4; no additional packages.

**Spec:** [Approved paid-return amendments design](../specs/2026-10-08-paid-return-amendments-design.md).

## Global Constraints

- Original authorizations, financial figures, calculation breakdowns and artifact bindings remain immutable. Original downloads remain available during revision-service failure.
- Only the supported tax year/region/form types can be revised. Reuse all existing signed-off rates, method locks, incomplete-return checks and second-check rules.
- Four declarations must be unchecked initially and saved for the exact revision digest. A historical lead-level declaration cannot authorize a revision.
- The paid purchase's tax year determines entitlement. Pending or failed payments do not grant it; a changed refund never triggers repricing.
- Session ownership includes existing customer MFA; token ownership requires an unexpired link and stepped-journey gates. Selectors are not credentials.
- No identity questionnaire, raw statement copies, electronic filing, extra fee, subscription or expanded document-editing permission.
- American English identifiers; existing customer declaration wording unchanged; no em dashes in new customer copy. Style with semantic tokens and Base UI's `render` convention.
- Keep port 3047 available. Apply migrations to test only after isolated validation. No production migration, deployment, merge, force push or changes to another worktree.
- Prefix shell tools with RTK, use Node 24.15.0, and pass tests plus lint before each commit. Preserve Native execution; final independent review follows the executing-plans skill.

## Review Focus

- A customer reloads while a draft is open: resume it and keep original/confirmed versions available (Tasks 3, 7).
- A delayed answer save lands during publication: reject stale publication or the now-closed draft write, never publish unconfirmed figures (Tasks 1, 4, 6).
- A paid historical record lacks a provable original association: keep its download working and refuse amendments with actionable copy (Tasks 2, 3).
- A response is lost after publication: a repeated request returns the same version and no extra charge (Tasks 1, 6).
- A PDF expires after later edits or new rates: recover from the selected frozen snapshot, including its filed/unfiled instructions (Tasks 5, 8).

## File and interface boundaries

New modules live in `lib/return-revisions/`: `types.ts` for shared contracts, `store.ts` for persistence, `ownership.ts` for verified case resolution, `purchase.ts` for exact paid associations, `candidate.ts` for ready server figures, `service.ts` for start/publish orchestration, and `view.ts` for both server pages. Keep billing out of revision publication.

New client modules live in `components/return-revisions/`: `AmendReturnDialog.tsx`, `RevisionVersionList.tsx`, `RevisionForm.tsx`, and `RevisionContext.tsx`. Existing Form and Questions pages mount these; do not put revision business rules inside `ExpenseCardView` or duplicate a payment flow.

Use one additive migration, `supabase/migrations/20261008160000_paid_return_revisions.sql` (first verify the version remains unused). It owns purchase/revision records, declaration binding columns, payment-to-authorization association, source concurrency protection and service-only RPCs.

The signatures below are the contract between tasks. `OwnedRevisionCase` contains server-resolved `leadId`, `profileId: string | null`, `subject: CaseFigureSubject` and a validated `taxYear`. `FilingStatus` is `"not_filed" | "filed"`. `RevisionFailure` is `{kind:"error";code:RevisionErrorCode}`; HTTP mapping is centralized in the revision service.

### Task 1: Persist immutable purchases, revisions and concurrent source versions

**Files:** Create `lib/return-revisions/types.ts`, `lib/return-revisions/store.ts`, `lib/return-revisions/store.test.ts`, `test/paid-return-revisions-migration.test.ts`, and the migration above. Modify `test/migrations.test.ts` only if a new policy assertion is necessary.

**Interfaces:** Export `PaidReturnPurchase` (`id`, `leadId`, `taxYear`, `paymentId`, `originalAuthorizationId`), `RevisionRecord` as a draft/published discriminated union, `RevisionCandidate` (`snapshot: AuthorizedFigures`, `digest`, `sourceVersion`, `flags`), and `PublishedRevision` with version, filing status, frozen snapshot, declaration ID and artifact ID. Store methods return `null` for absence and `"unavailable"` for failed reads.

Produce `RevisionStore.purchaseForCase(leadId,taxYear)`, `getRevision(id,leadId)`, `listPublished(purchaseId)`, `activeDraft(purchaseId)`, `startDraft({purchaseId,predecessorId,filingStatus,guidanceAcknowledged,profileId})`, `sourceVersion(leadId)`, and `publish({draftId,leadId,candidate,declarationId,artifactId,acknowledgedFlagCodes})`. Publication returns `{kind:"published",revision}` or a typed failure. Memory behavior must match SQL.

- [ ] Write failing storage and isolated PostgreSQL/PGlite tests. Assert one active draft per purchase, same-purchase predecessors, immutable published snapshots, service-only grants, repeat-start reuse, sequential publication numbers and repeat-publish reuse. Test two concurrent publication attempts and a stale `sourceVersion`; assert only one confirmed publication.

```ts
// Test: "rejects a revision publication after a concurrent source change"
expect(await store.publish(staleInput)).toEqual({ kind: "error", code: "figure_changed" });
expect(await store.listPublished(purchase.id)).toHaveLength(0);
```
- [ ] Run `npx vitest run lib/return-revisions/store.test.ts test/paid-return-revisions-migration.test.ts test/migrations.test.ts`; expect the new contracts to fail before implementation.
- [ ] Implement the records and RPCs. Add nullable `payments.return_authorization_id`, `return_declarations.revision_id`/`figure_digest`, and `question_submissions.return_revision_id`. Use immutable IDs and foreign keys with ownership/year checks; never cascade-delete financial or declaration evidence.
- [ ] Implement a monotonic per-lead source version, serialized under the same lead advisory lock used by publication. Increment on figure-affecting writes to `question_submissions`, `customer_document_removals`, `bank_statement_uploads`, `parsed_statements`, `categorize_proposals`, `statement_file_decisions`, `cis_documents`, `parsed_cis_statements`, `cis_review_confirmations`, vehicles and the lead's tax context. CIS pipeline activity that changes readiness also invalidates the source version. Profile vehicle/lock changes must invalidate every affected paid draft, not only its creation lead. Avoid incrementing on unrelated station/analytics updates. Read version before and after candidate reads; different values refuse.
- [ ] Publication locks the purchase and lead, compares the candidate source version and declaration digest, stages the final version number, and changes draft to published once. Paid answer/transaction submissions with a revision ID must name an active owned draft under that lock. Trigger checks apply only to a proven purchase, so old initial-purchase code and previous-schema rollout stay compatible.
- [ ] Run the task tests, full `npm test` and `npm run lint`; commit `feat(returns): persist paid return versions and guarded publication`.

### Task 2: Bind the exact initial authorization to the successful payment

**Files:** Create `lib/return-revisions/purchase.ts` and its test. Modify `lib/recompute/authorization-store.ts` and its test, `lib/billing/store.ts` and its test, `app/api/dashboard/authorize/route.ts` and its test, `app/api/billing/retry/route.ts` and its test. Create `config/return-revisions.ts` and its test.

**Interfaces:** Add `AuthorizationStore.saveAuthorizationRecord(input: SaveAuthorizationInput): Promise<{id:string}|"stale_documents"|null>` and `recordById(id,leadId)` returning the frozen figures plus artifact ID and ordering metadata. Keep the current boolean save method as a compatibility wrapper. Add `bindPaymentAuthorization(paymentId,authorizationId,leadId)` which cannot replace an existing association. Export `resolvePaidPurchase(leadId,taxYear): Promise<PaidReturnPurchase|RevisionFailure>` and `RETURN_REVISIONS_ENABLED`, default false.

- [ ] Write failing tests for exact authorization binding before charge, successful charge recovery, pending/failed refusal, repeated completion, a foreign authorization/payment, year mismatch and an existing £49 historical purchase. Assert binding failure never takes another payment.

```ts
// Test: "keeps the original purchase bound after a later authorization"
expect(await resolvePaidPurchase(leadId, "2025/26")).toMatchObject({ originalAuthorizationId: original.id });
expect(chargeFilingFee).not.toHaveBeenCalled();
```
- [ ] Run `npx vitest run lib/return-revisions/purchase.test.ts lib/recompute/authorization-store.test.ts lib/billing/store.test.ts app/api/dashboard/authorize/route.test.ts app/api/billing/retry/route.test.ts`; expect failures in new behavior.
- [ ] When the feature is enabled and schema exists, initial authorization saves/returns its exact record ID and binds the selected mandate before charge. Retry uses that recorded authorization. `resolvePaidPurchase` requires successful payment and persists an idempotent purchase binding. A pending association permits eventual success recovery without choosing a newer authorization.
- [ ] For historical paid cases, accept only one provable original association: one original authorization for the case/year, or multiple candidates with an identical frozen digest and the same artifact association. Ambiguous candidates, absent years or corrupt snapshots return `purchase_unavailable`; do not rewrite any original row. Disabled feature/old schema keep the existing paid download path. Missing new storage disables amendment entry points.
- [ ] Run task tests, full tests and lint; commit `feat(billing): bind paid returns to their original authorization`.

### Task 3: Resolve ownership and start or resume a revision

**Files:** Create `lib/return-revisions/ownership.ts`, `lib/return-revisions/service.ts`, their tests, and `app/api/return-revisions/start/route.ts` with route tests.

**Interfaces:** `resolveRevisionOwnership(proof: CaseOwnership): Promise<OwnedRevisionCase|null>`; `startReturnRevision(owner,input:{filingStatus:FilingStatus;guidanceAcknowledged:boolean}): Promise<{kind:"draft";draft:RevisionRecord;questionsHref:string}|RevisionFailure>`. The route body contains ownership, `filingStatus` and `guidanceAcknowledged`; it returns 201 for a new draft, 200 for resumption, 404 for unowned selectors, 409 for missing entitlement/acknowledgment, and 503 for unavailable storage.

- [ ] Write failing tests for token and session ownership (including expired token, another case, disabled token journey and verified-session MFA), missing/invalid filing answer, Yes without acknowledgment, unpaid/pending/failed payments and simultaneous start requests. Assert reload resumes the same draft and original authorization remains unchanged.

```ts
// Test: "requires amendment guidance acknowledgment for an already-filed return"
expect(await startReturnRevision(owner, { filingStatus: "filed", guidanceAcknowledged: false }))
  .toEqual({ kind: "error", code: "guidance_required" });
expect(startDraft).not.toHaveBeenCalled();
```
- [ ] Run `npx vitest run lib/return-revisions/ownership.test.ts lib/return-revisions/service.test.ts app/api/return-revisions/start/route.test.ts`; expect failures.
- [ ] Implement ownership from existing session/adoptable-case and unexpired-token helpers, with the same indistinguishable 404 policy. Validate entitlement with Task 2, choose the latest published predecessor or original, and call Task 1's idempotent draft start. Do not accept a lead, year, snapshot or payment ID from the client as proof.
- [ ] Run task tests, full tests and lint; commit `feat(returns): start paid answer revisions with verified ownership`.

### Task 4: Keep paid answer edits inside the active draft

**Files:** Modify `app/api/dashboard/answers/route.ts`, `app/api/dashboard/dispositions/route.ts`, `lib/question-submissions/store.ts`, `lib/live-questions/store.ts`, `lib/live-questions/submission-store.ts`, `lib/dispositions/store.ts`, `lib/dispositions/submission-store.ts`, and corresponding tests. Add `lib/return-revisions/edit-guard.ts` and its test.

**Interfaces:** Add optional `revisionId` to paid-answer request bodies and optional `returnRevisionId` to submission/write inputs. `authorizeRevisionEdit(owner,revisionId?): Promise<{kind:"unpaid"}|{kind:"draft";draftId:string}|RevisionFailure>` distinguishes initial editing from a proven paid draft; it never opens editing on a storage outage.

- [ ] Write failing tests for paid save without a draft (`409 revision_required`), foreign/closed draft, edits racing publication, answer-pair atomicity, transaction-only saves and vehicle-roster creation. Assert unpaid requests still save with unchanged bodies and permanent motor-method locks still refuse conflicting choices.

```ts
// Test: "refuses a paid answer save outside an active draft"
expect(response.status).toBe(409);
expect(await response.json()).toMatchObject({ error: "revision_required" });
expect(saveAnswersWithDispositions).not.toHaveBeenCalled();
```
- [ ] Run the affected API/store tests plus `lib/return-revisions/edit-guard.test.ts`; verify the new cases fail.
- [ ] Run the guard after ownership resolution and before any mutation. Carry the draft ID through every append path, including answer+disposition batches, vehicle creation and fallback memory stores. The SQL write-time guard from Task 1 must reject a draft closed after the HTTP check. Preserve original answer validation and calculation scope checks.
- [ ] Run task tests, full tests and lint; commit `feat(questions): require an active revision for paid answer edits`.

### Task 5: Build revision candidates and bind declarations to their digest

**Files:** Create `lib/return-revisions/candidate.ts` and its test. Modify `lib/declarations/store.ts`, `app/api/return-declaration/route.ts`, `components/declaration/DeclarationGate.tsx`, and their tests. Modify `lib/filing/sa103s-pdf.ts`, `lib/filing/calculation-report.ts` and their tests for revision cover/appendix instructions.

**Interfaces:** `loadRevisionCandidate(owner,purchase): Promise<RevisionCandidate|RevisionFailure>` uses existing `loadCaseFigure`, `getCisReviewDraft`, `incompleteReturnReason`, `filingAnswerSummary`, `buildCalculationBreakdown` and `preparedArtifactDigest`. `revisionArtifactDigest(candidateDigest,{version:number,filingStatus:FilingStatus}): Promise<string>` binds version labels and instructions to the file; candidate and artifact digests are distinct typed fields. Add `DeclarationStore.currentForRevision(draftId,digest)` and optional draft/digest fields to saves. `DeclarationGate` accepts optional `revisionId` and `onConfirmed` receives saved evidence `{id,figureDigest}` for revision calls.

- [ ] Write failing tests for ready and unresolved inputs, CIS review outstanding, before/after source-version change, original declaration reused, another draft's declaration, each unchecked statement and answer/explanation change after declaring. Pin unchanged initial-declaration requests and responses.

```ts
// Test: "does not reuse the original declaration for revised figures"
expect(await declarationStore.currentForRevision(draft.id, candidate.digest)).toBeNull();
// Test: "changes the artifact digest when amendment instructions change"
expect(await revisionArtifactDigest(candidate.digest, { version: 1, filingStatus: "filed" }))
  .not.toEqual(await revisionArtifactDigest(candidate.digest, { version: 1, filingStatus: "not_filed" }));
```
- [ ] Run `npx vitest run lib/return-revisions/candidate.test.ts lib/declarations/store.test.ts app/api/return-declaration/route.test.ts components/declaration/DeclarationGate.test.tsx`; expect failures in revision cases.
- [ ] Implement the candidate from server data, requiring the purchase tax year and the same CIS/readiness guards as initial authorization. Fingerprint the full figures/breakdown and source version. The revision declaration route independently reloads the candidate and saves all four true confirmations with its digest; never trust a client digest.
- [ ] Extend PDF options with `revision: {version:number;filingStatus:FilingStatus}`. Label records/cover as an amendment for filed cases and a revised return prepared before filing otherwise. Keep official form placements and personal fields unchanged; preserve default generator output for originals.
- [ ] Add PDF extraction assertions for both filing statuses and an expired-original recovery unaffected by revision options. Run task tests, full tests and lint; commit `feat(returns): bind revision consent and PDFs to confirmed figures`.

### Task 6: Publish and download revisions without billing

**Files:** Add `app/api/return-revisions/publish/route.ts` and tests; extend `lib/return-revisions/service.ts` and tests, `app/api/prepared-return/route.ts` and tests, and `lib/filing/prepared-artifact-store.ts` and tests only where version binding requires it.

**Interfaces:** `publishReturnRevision(owner,input:{draftId:string;declarationId:string;acknowledgedFlagCodes:readonly SecondCheckCode[]}): Promise<{kind:"published";revision:PublishedRevision}|RevisionFailure>`. Extend prepared-return JSON with optional `revisionId`; default means original. Central HTTP errors include `declaration_required`, `figure_changed`, `second_check_flags` (with flags), `pdf_unavailable`, `purchase_unavailable`, and `revision_required`.

- [ ] Write failing API/service tests that publish after matching declarations, reject stale figures or mismatched flag sets, reject drafts requested as PDFs, reject foreign IDs, recover an expired revision from its frozen snapshot, and return the same version on a lost-response retry. Mock setup/charge/retry as throwing functions and assert none are called for any revision operation.

```ts
// Test: "publishes a revision once after a lost response without charging"
expect(firstResult.kind).toBe("published");
expect(retryResult).toEqual(firstResult);
expect(await store.listPublished(purchase.id)).toHaveLength(1);
expect(chargeFilingFee).not.toHaveBeenCalled();
```
- [ ] Run `npx vitest run lib/return-revisions/service.test.ts app/api/return-revisions/publish/route.test.ts app/api/prepared-return/route.test.ts lib/filing/prepared-artifact-store.test.ts`; expect failures.
- [ ] Read the next publication number for this purchase's single active draft, prepare and validate the exact revision PDF, stage it with its version/instruction-bound artifact digest, and invoke Task 1's transactional publication. The transaction must confirm the expected version number as well as ownership, entitlement, draft state, declaration and source version. An already-published matching request returns that frozen version without rereading live answers. A changed request cannot rewrite it.
- [ ] Download by selected publication's snapshot/digest, checking its purchase and published state. If expired, regenerate the selected frozen version with its saved instructions. Original requests use the explicit original association when available; old-schema fallback retains the current safe original reader. Never route revision operations through authorization's charge endpoint.
- [ ] Run task tests, full tests and lint; commit `feat(returns): publish and download paid revisions without charging`.

### Task 7: Wire shared paid Form and Questions journeys

**Files:** Create `components/return-revisions/AmendReturnDialog.tsx`, `RevisionVersionList.tsx`, `RevisionForm.tsx`, `RevisionContext.tsx`, their tests, and `lib/return-revisions/view.ts` with tests. Modify `components/upload/ReturnCloseBody.tsx`, both Form pages, both Questions pages and their tests. Modify revision-context consumers `ExpenseFormPage.tsx`, `ExpenseCardView.tsx`, `QuestionRunner.tsx`, `PaymentSelection.tsx`, `PaymentInclusion.tsx`, `TransactionLedger.tsx`, `ChangeAnswerPanel.tsx`, `components/upload/VanSetup.tsx` and their relevant tests.

**Interfaces:** `loadRevisionView(owner,selector?:string): Promise<RevisionView|RevisionFailure>` produces original, draft, or published view data with version list and amendment availability. `RevisionContext` exposes `{revisionId:string|null;editable:boolean}` to answer request builders. `RevisionForm` consumes a server candidate and predecessor refund, saves declarations, publishes and downloads; it has no card/payment component.

- [ ] Write failing UI/page tests for paid original + amendment entry, unselected filing question, Yes guidance/acknowledgment, No start, resume draft, original/Revision 1/Revision 2 selectors, updated refund, four unchecked declarations and **Confirm and download revised PDF**. Assert no Stripe card mount, no £99 payment action and no form version based on live inputs when viewing a confirmed version.

```ts
// Test: "requires four fresh confirmations and never mounts Stripe for a paid revision"
expect(screen.getAllByRole("checkbox")).toHaveLength(4);
for (const checkbox of screen.getAllByRole("checkbox")) expect(checkbox).not.toBeChecked();
expect(screen.queryByText("Enter your card details")).not.toBeInTheDocument();
expect(screen.queryByRole("button", { name: /Pay £99/ })).not.toBeInTheDocument();
```
- [ ] Run new component/view tests and both Form/Questions page tests; expect failures before wiring.
- [ ] Implement **Amend my answers**, **Have you already filed this return with HMRC?**, **Continue with an amendment**, **Continue to revised return**, **No additional payment required** and **Confirm and download revised PDF**. Link filed guidance to `https://www.gov.uk/self-assessment-tax-returns/corrections`; require explicit acknowledgment and avoid guessed eligibility/deadlines.
- [ ] Both route doors parse a revision selector, use the shared view model and carry it between Questions/Form. Every nested answer/disposition save includes the active draft ID. Paid Questions without a draft provide read-only review and an amendment entry point; don't present controls that issue known-refused saves. Ensure Base UI controls are actually disabled, not only native inputs inside a fieldset.
- [ ] The draft notice explains saved edits do not replace the original. Original download remains reachable while editing and on errors. Declaration or publication `figure_changed` reloads the candidate and clears confirmations. Second-check responses show the exact returned flags before confirmation. Download recovery never restarts payment.
- [ ] Run task tests, full tests and lint; commit `feat(returns): add paid amendment journeys and version history`.

### Task 8: Validate rollout and the real browser/PDF flow

**Files:** Add `e2e/paid-return-revisions.e2e.ts` following the repository Playwright conventions. Extend `app/dev/return-preview/fixture.ts`, `preview.tsx`, `preview.test.tsx` and `page.tsx` for fabricated original/revision UI states. Update `.claude/rules/filing.md`, `.claude/rules/billing.md`, `.claude/rules/recompute.md` and `docs/corrections-log.md` only for observed corrections. Add `docs/paid-return-revisions.md` with rollout and recovery instructions.

**Interfaces:** Uses completed APIs and route selectors. No new product interfaces. The test-only browser fixture must use isolated fabricated data and explicitly deny billing requests; the final real server test uses the existing sandbox case and test database.

- [ ] Add the E2E fixture tests for saved original versus revised totals, filed guidance, browser reload/history, mobile layout, unchecked consent, double clicks and retry after a lost response. Assert original download bytes are unchanged while the same stored artifact exists. Deny and count setup/authorize/retry/Stripe charge requests for all revision journeys.

```ts
// Test: "downloads both confirmed versions without changing the purchase or charging again"
expect(originalAfter.equals(originalBefore)).toBe(true);
expect(revisedPdf.subarray(0, 5).toString()).toBe("%PDF-");
expect(paymentRequests).toHaveLength(0);
await expect(page.getByRole("button", { name: "Download my PDF", exact: true })).toBeVisible();
```
- [ ] Run migration constraints against an isolated database. Verify unique migration prefix and service-role grants. Then apply the additive migration to quibo-test only, enable `RETURN_REVISIONS_ENABLED` for the local/test environment and restart the owned server on port 3047. Verify missing-schema/feature-off original downloads separately before rollout.
- [ ] On `http://localhost:3047/upload/97310214-8ee4-48e8-a1a3-02887148c63d/return`, save the original PDF/hash; start No revision, change one genuine answer, review the new refund, confirm all four declarations and any second check, publish and download. Refresh, compare original hash and confirm published refund remains frozen after another draft edit. Exercise Yes on a second revision and inspect its amendment instructions. Check exactly one preexisting successful sandbox charge still exists.
- [ ] Repeat ownership/edit/publication checks through the signed-in route with a controlled verified session. Check browser console/network failures, desktop/mobile overflow and real controls. Extract revised PDF text and visually inspect its cover, official figures, explanation and page breaks; force artifact expiry in an isolated fixture and verify frozen recovery.
- [ ] Run `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`, `npm run test:e2e`, and `npm run preview` on an unused port. All must pass; leave 3047 running. Do not use a production Stripe key or overwrite another preview process.
- [ ] Update documentation with schema-first rollout, default-closed feature gate, legacy binding limits, version retention/recovery and no-production-actions boundary. Commit `test(returns): verify paid amendment recovery and purchase preservation` after tests/lint pass.
- [ ] Obtain the Native workflow's independent final review, fix material findings and rerun affected checks. Push to the existing branch/PR without force; rewrite its description to cover the final behavior and validation. Report the tested sandbox outcome, schema changes and remaining production rollout requirement. Do not merge or deploy.

## Plan review and execution

Self-review against the approved spec: Tasks 1–2 own immutable purchase/version records and compatibility; Tasks 3–4 own ownership, filing acknowledgment and guarded drafts; Tasks 5–6 own figure-bound declarations, PDF preparation, publication and idempotency; Tasks 7–8 own both journeys, guidance, recovery and real verification. The five Review Focus conditions each have explicit tests above.

Native is already selected. After Gabriel reviews this plan, use `superpowers:executing-plans` and preserve that method; do not ask for an execution choice again. No product implementation is included in this planning commit.
