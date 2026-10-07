# Return Check Removal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove Blocked Returns and TR2 return-type rejection while preserving truthful form answers and other validation.

**Architecture:** Stop refusal writes and remove the UI in a compatible app release; drop the tracking schema in a later migration. Supplementary-page instructions travel with both download variants.

**Tech Stack:** TypeScript, Next.js, Vitest, PostgreSQL, existing HMRC PDF renderer.

**Spec:** `docs/superpowers/specs/2026-10-07-admin-records-and-documents-design.md`

## Global Constraints

All constraints and preflight requirements in `2026-10-07-admin-records-and-documents.md` apply. Remove TR2 unsupported-type rejection only; retain tax-year/rates/region/turnover, ownership, payment and malformed-input requirements. Do not generate new supplementary forms.

## Review Focus

- Multiple Yes answers: print each answer unchanged (Task 1).
- Self-employment No: allow preparation without relabelling that answer (Task 1).
- Missing TR2 answer: still reject the incomplete printed-answer input (Task 1).
- Handwritten PDF: provide additional-page instructions without stop/contact-us wording (Task 2).
- Old worker still running: table contraction must wait for no-write app deployment (Task 3).

### Task 1: Allow answered TR2 combinations

**Files:** Modify `app/api/prepared-return/route.ts`, its `route.test.ts`, `lib/filing/sa103s-return.ts`, its test, `components/file-help/PrepareReturnForm.tsx` and its existing tests. Delete `lib/filing/refusal-store.ts` after callers are removed.

**Interfaces:** Keep `FilingSupplementaryPages`, `SA100_TR2_QUESTIONS`, prepared-return request/response and PDF-filler contracts. Remove `unsupportedSupplementaryPages`, `unsupportedSupplementaryPageKeys`, `unsupportedSupplementaryPagesMessage` and `getRefusalStore` only after a caller search.

Representative test assertion, using the existing valid body and filler spy:

```ts
it('preserves additional-income answers without refusing the return', async () => {
  const body = validBody();
  body.personal.supplementaryPages.employment = true;
  const response = await POST(requestFor(body));
  expect(response.status).toBe(200);
  expect(preparedInput().personal.supplementaryPages.employment).toBe(true);
});
```

Use the current test suite's actual fixture/spy helper names; these assertions define the required behaviour.

- [ ] Add parameterised route tests for each formerly rejected answer, several combined Yes answers and self-employment No, in JSON and PDF formats. Assertions: successful response and returned/filler supplementary answers equal the submitted answers. Add missing-answer assertion `status === 400`; preserve other rejection tests. Confirm the new successful-response test fails against the current gate with `npm test -- app/api/prepared-return/route.test.ts`.
- [ ] Remove the TR2 rejection branch, refusal write and tracking-only lead attribution. Inspect client schema and controls for the same rejection and remove only that condition. Preserve answer-completeness validation and field collection.
- [ ] Remove unused refusal helpers/mocks and replace tests that demand rejection with tests above. Run route, domain and component tests; expected all pass. Run full tests/lint before committing `feat: allow additional return types without refusal tracking`.

### Task 2: Make download instructions reflect the new behaviour

**Files:** Modify `lib/filing/sa103s-return.ts`, its tests, `components/file-help/PrepareReturnForm.tsx`, `app/terms/page.tsx` and `.claude/rules/filing.md` where refusal claims exist. Inspect other callers of `POST_CHECKLIST` and `HANDWRITTEN_POST_CHECKLIST` before changing copy.

**Interfaces:** Preserve exported checklist arrays and the current PDF cover-sheet renderer.

- [ ] Add cover-sheet/domain tests asserting both variants mention obtaining and including required supplementary pages, identify supplied SA100/SA103S, and lack the obsolete stop/contact-us requirement. Verify failure with `npm test -- lib/filing/sa103s-return.test.ts`.
- [ ] Replace rejection instructions with actionable completion instructions. Keep answer truthfulness, signatures, identity completion and filing deadline items. Remove obsolete manual-review offer wherever it depended on this refusal.
- [ ] Generate a representative PDF for both variants and inspect the cover sheet for clipping and meaning. Run `npm test -- lib/filing/sa103s-return.test.ts components/file-help/PrepareReturnForm.test.tsx` and `npm run check:no-em-dash`; expected zero failures. Run full tests/lint, commit `docs: explain additional pages in return downloads`.

### Task 3: Remove dashboard and contract refusal schema

**Files:** Modify `lib/admin/nav.ts`, `lib/admin/palette-items.ts`, `lib/admin/tables.ts` and their tests; delete `app/admin/tr2-refusals/page.tsx`. Update `lib/privacy/erasure-map.ts` and its test. Add a unique forward contraction migration and migration integration test in `test/admin-records-migrations.test.ts`.

**Interfaces:** Existing navigation and table registries lose only the refusal destination. No replacement tracking endpoint/table is created.

- [ ] Add registry tests asserting the route/view is absent and other destinations remain. Add isolated migration test: seed a refusal row, apply explicit drop migration, assert `to_regclass('public.tr2_refusals') IS NULL` and no dependent object references remain. Verify failure before implementation.
- [ ] Remove UI/config and dedicated schema objects identified by preflight. Keep historical migrations. Prepare contraction SQL outside migration discovery until the no-write app release is verified deployed.
- [ ] After that prerequisite, release the contraction migration, update privacy/schema types and verify anonymous/authenticated grants are unchanged elsewhere. Run isolated migration tests, full tests/lint and browser navigation check. Commit `feat: remove blocked returns records`.
