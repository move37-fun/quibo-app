# Current bank corpus implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans.

**Goal:** 22 permanent, valid, marked 2026/27 GBP statement fixtures with live parser/categoriser evidence.
**Architecture:** Hybrid source-layout reconstruction backed by integer-pence ledgers and existing corpus engine. Test-only year admission; runtime changes only for proven general defects.
**Tech Stack:** Python/PyMuPDF, TypeScript/Vitest, Next.js, GitHub Actions.
**Spec:** docs/superpowers/specs/2026-11-02-current-bank-corpus-design.md

## Global Constraints
Every page: SYNTHETIC TEST DOCUMENT / NOT A REAL BANK STATEMENT. Fictional details only. 6 April 2026 through 5 April 2027. All 22 new cases must succeed; do not relax reconciliation. Never change existing release branch or originals. No production tax-year or rate change. No customer messages.

## Review Focus
Hidden original identity text/images; reverse and end-of-day running balances; continuation rows counted twice; no proposals despite completed run; old prompt pins on reparse.

### Task 1: Admit current year in test cases
Files: lib/ai-testing/tax-year.ts and tests; lib/ai-testing/cases.ts; lib/ai-corpus/load.ts.
Interface: isAiTestTaxYear(value: unknown): value is string. Existing permitted years plus 2026/27 only.
- [ ] Test current-year test acceptance and production eligibility unchanged, invalid years rejected. Watch failure.
- [ ] Implement shared test validator; run focused and baseline tests.

### Task 2: Reconstruct and register fixtures
Files: scripts/ai-corpus/build-current-bank-fixtures.py; test/fixtures/ai-intake-corpus/11-current-bank-statements/**; manifest/hashes/docs; fixture validation test.
Interface: per-layout inputs/source.json holds dates, balances and all posted rows in pence. PDF generated from these facts and original layout geometry; assertions independently verify them.
- [ ] Write failing validation for exactly 22 scenarios, 2026/27, complete reconciled ledgers, proposal expectations and registered hashes.
- [ ] Inspect all source pages; implement layout profiles and generator preserving columns, ordering, typography and page structure.
- [ ] Generate PDFs and independently inspect text/renders on every page. Verify no original identities, every-page watermark, arithmetic and correspondence to expected rows.
- [ ] Run fixture validator and parser/categoriser tests.

### Task 3: Review and release
- [ ] Full tests, lint, typecheck, build, Worker checks if runtime changed.
- [ ] Fresh independent review; fix material findings with regression tests.
- [ ] Create successor release PR, refer to #826, close superseded PR only once replacement exists. No writes to its branch.
- [ ] Stage using repository GitHub Actions; run live full corpus and inspect each actual parse/reconciliation/proposal result. Fix general defects only.
- [ ] Production only after all 22 positive cases succeed and environment approval gate permits.
- [ ] Publish approved bank prompt using production AI Testing UI; govern repin/retry of Alex documents, verify Questions readiness without sending messages.
- [ ] Record per-document outcomes and exact blockers; fixture coverage is not universal format compatibility.
