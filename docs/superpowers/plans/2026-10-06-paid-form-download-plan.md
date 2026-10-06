# Paid Form Download Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Replace the final Form questionnaire and preview with a £99 paid download of an official return containing verified financial figures and blank personal fields.

**Architecture:** Keep the shared token/session close and existing ownership, immutable authorization, private artifact storage and Stripe charge boundaries. Add a focused handwritten-pack builder used by case-owned preflight and artifact recovery; preserve independent printed-form validation. Payment succeeds only after a matching private PDF is ready, and downloading requires a successful stored payment.

**Tech Stack:** Next.js 16, React 19, TypeScript, Base UI, Vitest, LibPDF, Stripe, Cloudflare Workers.

**Spec:** [Approved design](../specs/2026-10-06-paid-form-download-design.md).

## Global Constraints

- Work in `.claude/worktrees/calculator-flow` on `feature/calculator-flow`; preserve unrelated changes.
- New purchases cost exactly 9900 pence; completed historical charges and downloads retain their existing price.
- Exact copy: “Claim a full refund of your £99 fee within three months of your filing date if HMRC pays you nothing or less than £99.”
- Display the server-calculated `overpaidPence` with two decimal places; do not subtract the fee or promise HMRC's eventual decision.
- No customer PDF preview, Form tax questions, identity inputs or fabricated declaration acceptance.
- Keep year, region, financial completeness, short-form turnover, loss, template, ownership and billing gates.
- No deployments, live Stripe calls, actual refunds or environment flag changes.
- Run tests and lint before committing. A failing baseline blocks commits, not implementation or diagnosis.

## Review Focus

1. An old £10/£49 unpaid mandate cannot charge under a new £99 button; require a new £99 mandate (Task 2).
2. A forged ownership, artifact ID, price or personal payload cannot change the pack or unlock bytes (Tasks 1, 3).
3. An expired artifact during retry must rebuild from the immutable authorization before any charge (Task 4).
4. A double click, reload or pending charge cannot create duplicate payment or disclose the PDF (Tasks 3–5).
5. Stored historical personal details must never enter a new handwritten pack; signatures and unanswered Yes/No fields stay blank (Task 1).

---

## File map

- Create `lib/filing/paid-return.ts` and tests: pure handwritten pack from `AuthorizedFigures`, preserving form safeguards.
- Modify `app/api/prepared-return/route.ts` and tests: verified case preflight, private artifact recovery and paid PDF delivery without personal data.
- Modify `lib/billing/mandate.ts`, `lib/billing/return-entitlement.ts` and tests: flat new price, successful-payment entitlement.
- Modify `app/api/dashboard/authorize/route.ts`, `app/api/billing/retry/route.ts` and tests: server-only preparation, price checks and retry recovery.
- Modify `app/api/upload/return-preview/route.ts` and tests: closed preview endpoint.
- Modify `components/upload/ReturnCloseBody.tsx`, `ReturnCalculationExplanation.tsx`, `components/dashboard/AuthorizationFlow.tsx` and tests: payment-only final card and collapsed calculations.
- Modify token/dashboard return pages and tests: new price and payment availability, remove declaration/name dependencies.
- Add `app/dev/return-preview/page.tsx`: development-only final Form fixture without live billing or private data.
- Update `.claude/rules/filing.md` and approved spec status: record the new handwritten customer pack and payment boundary.

### Task 1: Build verified handwritten packs

**Interfaces:** consumes `AuthorizedFigures`; produces `preparePaidReturn(snapshot: AuthorizedFigures): PreparedReturn` in `lib/filing/paid-return.ts`.

- [x] Add failing tests named `keeps personal and unanswered fields blank`, `copies every authorized financial box`, and parameterized `refuses unsupported or incomplete returns`. Assert `sa100.identifiers === 'handwritten'`, `sa100.fullName === ''`, absent UTR/NI/address/bank/trading/supplementary answers, preserved box 10 and both allowance boxes. Render real templates and assert the PDF has official pages, financial figures and handwriting instructions.
- [x] Run `npm test -- lib/filing/paid-return.test.ts`; expect failure before the builder exists.
- [x] Implement the builder using `prepareSa103sReturn`, `fullName: ''`, `businessDescription: 'Construction subcontractor'`, snapshot year/region/boxes. Reject unsupported year/region, invalid or negative financials, turnover >= short-form ceiling and net loss; do not touch printed validators.
- [x] Run builder, return model and real-PDF tests; expect all pass.
- [x] Commit task files only after full tests and lint pass; otherwise record the blocking failures.

### Task 2: Set new mandates to £99 and require payment

**Interfaces:** preserve `createMandate(input: CreateMandateInput): Promise<CreateMandateResult>` and `returnEntitlement(leadId: string)`; new mandates persist `QUIBO_FEE_AMOUNT` (9900), entitlement requires `successfulPaymentForLead`.

- [x] Add failing mandate tests for low/high refund and launch/paid cohorts: `expect(amountPence).toBe(9900)`. Add entitlement tests: legacy free cohort without successful payment is not ready; old successful £10/£49 payments are ready; billing disabled without a successful payment is not ready.
- [x] Run `npm test -- lib/billing/mandate.test.ts lib/billing/return-entitlement.test.ts`; expect failures on old band/free behavior.
- [x] Use the flat fee only for new mandate creation, retaining cohort and billing flags. Do not update existing successful rows or change charge helper's stored-amount semantics. Do not reuse an old unpaid price for a new purchase.
- [x] Run those tests plus existing billing charge/store tests; expect pass.
- [x] Commit only after full tests and lint pass.

### Task 3: Prepare privately and close unpaid document routes

**Interfaces:** preserve route `POST(request: Request)` exports. Case-owned `?format=preflight` accepts `{ownership}` and returns `{ok:true, artifactId:string, figureDigest:string}`; `?format=pdf` serves the matching artifact only after successful payment.

- [x] Add failing route tests for both ownership kinds: no `personal`/`declaration` required; forged personal/figures ignored; preflight exposes no bytes/URL; failed preparation never calls charge. Parameterize unpaid `pdf`, `boxes`, `html`, default and legacy ownership keys, asserting no document output. Assert preview POST returns 410 `{error:'preview_unavailable'}` and never loads templates.
- [x] Run prepared-return/preview route tests and observe new failures.
- [x] Branch verified case preparation before printed personal validation, using Task 1's builder and existing digest/store/template pipeline. Require payment for every customer document format; preserve paid legacy formats for already-open consumers. Preserve anonymous printed helpers but reject malformed explicit ownership rather than falling through to anonymous mode. Replace preview route with 410 JSON.
- [x] Remove `filingDetails` dependence in authorize; call ownership-only preflight, verify digest, mark ready and attach artifact before charge. Require a 9900 saved mandate for a new charge; return `new_card_required` for old unpaid prices. Preserve completed-payment response and flags/code security checks.
- [x] Run route tests for ownership/MFA, unsupported figures, tampering, preflight failure, disabled flags and already-paid recovery; expect pass.
- [x] Commit only after full tests and lint pass.

### Task 4: Recover missing PDFs without reasking questions

**Interfaces:** reuse `preparedArtifactDigest(figure: AuthorizedFigures): Promise<string>` and `PreparedArtifactStore.stage/markReady/readyById/latestReady`; recovery binds replacement artifacts through `replacesArtifactId`.

- [x] Add failing retry/download tests: expired artifact builds from saved authorization, live case changes cannot change printed amounts, corrupt/missing templates stop charging, pending/successful payments never recharge, historical ready artifacts return unchanged.
- [x] Run retry and prepared-return route tests; expect failures on expired-artifact recovery.
- [x] Use ownership-only preflight to recover missing artifacts before retry and after paid-download expiration. Retain matching old artifacts; use snapshot figures for replacement packs and no filing-draft PII. Enforce 9900 on unpaid retry mandates and preserve charge idempotency.
- [x] Run retry, prepared-return, digest/store and charge tests; expect pass.
- [x] Commit only after full tests and lint pass.

### Task 5: Replace the Form UI with the final paid download

**Interfaces:** preserve shared `ReturnCloseBody` route props where compatibility needs them; `AuthorizationFlow` gains `compact?: boolean`, suppressing duplicate financial summaries only in this final card. Calculation explanation defaults to collapsed.

- [x] Add failing component tests for exact calculated refund, £99 fee/guarantee, no preview fetch/embed, no declaration/identity/questionnaire, collapsed accessible calculations, and payment controls inside the top card. Verify card-save -> priced action -> successful automatic download, failed/pending no download and reload recovery.
- [x] Run close/calculation/authorization component tests; expect old UI failures.
- [x] Rewrite close body as a payment-only card plus calculation explanation. Reuse AuthorizationFlow/card/code/flag/payment recovery with explicit £99 action, no `filingDetails`. Download by POSTing `{ownership}` only after success, with object URL used only for the paid file handover. Show retry errors and a manual paid-download retry control. Set the calculation accordion default to `[]`.
- [x] Update both server pages to display 9900 for new purchases, require replacing old unpaid mandates, and stop loading declaration/name data for the Form UI. Keep authorized amounts on recovered paid cases.
- [x] Run components and both return-page tests; expect pass.
- [x] Commit only after full tests and lint pass.

### Task 6: Verify the whole journey and document the result

**Interfaces:** development fixture reuses the production close with deterministic fake fetch/Stripe controls; it must 404 outside development.

- [x] Add a local fixture and browser regression proving collapsed keyboard controls, no PDF before payment, card-only inputs and automatic paid download at desktop/mobile widths. Test ownership/PDF/payment behavior with mocked transports, never a live card.
- [x] Run all tests, typecheck, lint, build and Cloudflare preview; inspect every result. Diagnose baseline failures by requirements and behavior, never by blindly weakening assertions. Record unrelated remaining failures accurately.
- [x] Review the implementation against every spec requirement; obtain one fresh whole-change review, fix material findings with reproducing tests.
- [x] Update filing rules to supersede obsolete name/declaration-question traps for the new case-owned handwritten pack. Record verification and any limitation in the execution ledger.
- [x] Commit only this feature's files after tests and lint pass. Leave the branch/worktree ready for local testing; do not deploy, merge or publish.

## Execution notes

- Implemented all six tasks in the existing calculator-flow worktree. Baseline failures were stale assertions for the already-committed Questions changes; corrected accessible input queries and automatic-sorting expectations without changing that implementation.
- Task commits were consolidated into one feature commit after the full suite became green. The initial failing baseline prevented earlier commits.
- Review added frozen-snapshot Form rendering and replacement-card recovery, plus atomic purchase reservation and same-key timeout recovery. The new migration creates only a service-role-only RPC; no existing row or price changes. It was executed against an isolated temporary PostgreSQL engine, including API-role denial checks. Apply it to the test database before testing real checkout; it has not been applied to any shared database.
- Kept paid legacy HTML/box formats behind entitlement for compatibility; preflight and every unpaid format disclose no document. No online declaration acceptance is invented.
- Local fixture: `http://127.0.0.1:3043/dev/return-preview`, with fabricated figures and simulated payment only. Its paid action downloads a real generated example pack. Ready, pending, paid and declined modes are available. Both fixture routes return 404 in production.
- Verification: 5,556 tests passed (14 intentionally skipped), typecheck and lint passed (two pre-existing lint warnings), production and Worker builds passed. Desktop/mobile browser, keyboard accordion and real example PDF download passed without real billing requests or page errors. The PDF cover was rendered and checked; layout regression now reserves clearance above the footer.
- Independent review is complete with no remaining Important findings. An unresolved Stripe reservation older than 23 hours stays closed for operator reconciliation rather than risking another charge after idempotency retention expires.
- No deployment, shared database mutation, live Stripe request, merge or push was performed. Branch and local fixture are retained for review.
