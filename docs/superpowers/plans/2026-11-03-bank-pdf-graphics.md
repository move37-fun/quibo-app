# Bank PDF graphics repair implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Continue native implementation under the user's existing authorization.

**Goal:** Independently verify and categorize the two authorized bank PDFs while retaining exact source/arithmetic checks and automated processing.

**Architecture:** Replace the resource-presence blacklist with bounded content interpretation using the installed LibPDF decoder. Account for every source text code and actual graphics state; extend generic table and non-transaction-page handling only from observed source evidence. Version the validator and resume historical evidence through the existing governed UI.

**Tech Stack:** TypeScript, @libpdf/core 0.4.2, Vitest, existing corpus engine, Cloudflare Workers and Supabase migrations.

**Spec:** `docs/superpowers/specs/2026-11-03-bank-pdf-graphics-design.md`, refining the approved running-balance validation design.

## Global constraints

- No additional AI extraction, external processor, manual document approval, financial tolerance or bank-name dispatch.
- Preserve the existing full reconciler, immutable parse/evidence history and CIS readiness gate.
- Actual customer bytes and parsed evidence stay private and uncommitted; synthetic PDFs carry the exact conspicuous marking on every page.
- Preserve 15 MB, 200 pages, 1M extracted characters and 10k source-row limits. Bound token/operator/glyph work separately.
- Source code counts and visible glyph geometry must agree before ordered source comparison.
- Production writes use GitHub migrations/deployments and the governed admin UI only. No WhatsApp/SMS.

## Review focus

- A missing font or unmapped glyph silently removing a row: source-code accounting regression in Task 1.
- Type3 paint outside its declared metrics or zero visible ink: glyph program regressions in Task 1.
- A bitmap with unchanged stream but changed mask/color/decode: complete asset fingerprint regression in Task 1.
- A missing table row or nonempty ancillary statement: independent page classification regressions in Task 2.
- Old immutable rejection or stale proposals surviving a version change: SQL and governed historical resume regression in Task 3.

### Task 1: Account for text and actual PDF graphics

**Files:** create `lib/statement-parse/pdf-content.ts`, `pdf-content.test.ts`, `bank-source-graphics.ts`, `bank-source-graphics.test.ts`; modify `bank-source.ts` and source PDF test helpers.

**Interfaces:** `readPdfOperations(bytes: Uint8Array)` yields typed operands and operators with byte positions. `inspectBankSourcePage(pdf: PDF, page: PDFPage)` returns extracted source characters/lines and image placements, or throws an explicit unsupported/resource error.

- [ ] Add tokenizer regressions for comments, escaped names, nested strings/arrays, hex bytes, truncated syntax, nesting/work limits and fake operator words inside text. Run tests and observe missing implementation failures.
- [ ] Implement bounded PDF operand parsing without copying library internals. Run tokenizer tests; expected all pass.
- [ ] Add real synthetic PDF regressions for opaque ExtGState, unused resources, rule/background paint, Type3 glyphs, clipping, paint order, invisible/covered/off-page/blank/unmapped glyphs and altered image definitions. Observe positive cases fail against the current blacklist.
- [ ] Implement invoked-state interpretation, code/sequence accounting, actual Type3 paint bounds and supported asset identity. Preserve explicit refusals for unsupported operators/ambiguity. Run graphics/source tests; expected all positives and negative guards pass.
- [ ] Verify private actual graphics stage without logging text, then Worker costs. No successful-source claim before Task 2. Run lint plus focused tests before committing.

### Task 2: Independently enumerate the complete statement layout

**Files:** modify `bank-source.ts`, source tests/helpers; add synthetic layout fixtures/generator in established corpus locations and update manifest/hashes/documentation.

**Interfaces:** retain `verifyBankSource(bytes, parsed)` and its existing result/evidence contract; consume Task 1 source characters/graphics evidence.

- [ ] Reproduce actual generic cues with fictional data: bare printed period, signed right-aligned amounts, prefixed GBP headers, wrapped narratives, repeated footers, explicit empty auxiliary statement and regulatory information pages. Expect current extraction to reject these.
- [ ] Implement source-only region/column classification and narrowly defined date/whitespace normalization. Require all rows and all ancillary monetary regions accounted for. Add omissions, direction, boundary, period and nonzero ancillary negatives.
- [ ] Run private actual exact source comparisons. Any mismatch is a diagnosis, never an instruction to overwrite source or saved rows. Both actual documents must verify before readiness claims.
- [ ] Render/extract every new synthetic PDF, update corpus scenarios/expected outputs/SHA hashes, run corpus validation and source/layout tests. Expected exact positives and explicit negative refusals. Commit after lint/tests.

### Task 3: Version the verifier and retain bounded automatic recovery

**Files:** `running-balance.ts`, additive migration, version-related SQL/service tests, automatic-source runbook and correction log.

**Interfaces:** new validator version `2026-11-03.2`; application snapshot/readers and database consuming/resume functions use the same current version.

- [ ] Add regression for old rejected evidence becoming eligible for a new local check while old verified evidence/proposals remain stale. Test source/AI budgets and no parser resend. Observe failure under prior version.
- [ ] Add compatible migration and version change; run relevant SQL/service tests and PostgreSQL concurrency checks. Expected old history retained, no stale acceptance and one governed batch resume.
- [ ] Run full unit suite, lint, typecheck, build and Worker preview. Expected all applicable gates pass before commit and independent final review.

### Task 4: Stage, release and recover the actual case

- [ ] Open PR against develop, complete exact-head CI, deploy staging through Actions.
- [ ] Run all 30 existing PDFs plus new fixtures through the live corpus; inspect every actual result. Run fresh automatic synthetic case and historical version recovery without parser resend.
- [ ] Release the validated tree through main and the existing production environment gate; verify migration/code alignment.
- [ ] Use actual production admin Resume automatic checks, inspect both durable source results and categorization proposals. No unsolicited prompt publication or reparse.
- [ ] Report actual bank readiness separately from missing CIS and tax-year coverage. Preserve per-document evidence and synthetic visuals; remove private scratch copies at completion.

## Self-review

Task 1 produces trusted source geometry for Task 2; Task 3 binds the changed semantics to current durable evidence before Task 4 uses it. Actual compatibility, positive/negative coverage and runtime behavior are release gates, not deferred promises. No new product authorization is requested.
