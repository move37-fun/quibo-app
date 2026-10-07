# Lead Import Removal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Retire cohort import records and tooling without breaking Facebook → n8n lead capture or losing consent evidence.

**Architecture:** Add per-lead provenance and trusted form configuration, deploy a compatible formId contract, switch n8n, then drop batch relationships. Consent permission remains server-determined.

**Tech Stack:** TypeScript, Next.js, Supabase, Vitest, n8n request mapping.

**Spec:** `docs/superpowers/specs/2026-10-07-admin-records-and-documents-design.md`

## Global Constraints

All master-plan constraints apply. Preserve current consent/withdrawal fields and original timestamps. Unknown evidence remains null. Do not send customer messages during verification.

## Review Focus

- Legacy null declaration remains unknown after backfill (Task 1).
- Forged payload permission cannot cause a send (Task 2).
- Missing form configuration fails before a lead insert (Task 2).
- Retry during contract switch preserves leadgenId idempotency (Task 2).
- n8n still posting batchId prevents contraction (Task 3).

### Task 1: Preserve evidence and introduce trusted form configuration

**Files:** Create `lib/lead-form/consent-config.ts`, its test, `lib/leads/consent-provenance.ts`; modify `lib/leads/store.ts`, its tests, `lib/admin/lead-detail.ts` and lead consent rendering in `app/admin/leads/[id]/page.tsx`. Add an additive migration and tests in `test/admin-records-migrations.test.ts`.

**Interfaces:** Export `ConsentProvenance` with `statement: string | null`, `statementSource: string`, `privacyNoticeUrl: string | null`, `formId: string | null`, `formName: string | null`, `campaignId: string | null`, `campaignName: string | null`, `channel: string`, `whatsappNamedInConsent: boolean | null`, `configVersion: string | null`. Add `Lead.consentProvenance?: ConsentProvenance`. Export `loadFormConsent(formId: string): ConsentProvenance | null`, reading validated `LEAD_FORM_CONSENT_CONFIG` JSON keyed by exact form ID with a version and explicit declaration; no regex inference.

- [ ] Add tests for unknown/malformed configuration, false/null/true declarations and evidence equality. Add migration fixtures with matched batches, null legacy evidence and organic leads; assert original wording, declaration and timestamps survive and organic provenance stays null. Run focused tests and verify failure.
- [ ] Implement the configuration parser and additive `leads.consent_provenance` field/backfill. Keep old relationship intact. Change admin consent evidence rendering to use provenance with a transitional batch fallback; preserve the existing current consent state.
- [ ] Run configuration/store/detail tests and isolated migration fixture assertions. Full tests/lint, commit `feat: preserve lead consent evidence independently of imports`.

### Task 2: Switch n8n contract compatibly

**Files:** Modify `app/api/leads/from-lead-form/route.ts`, its test, `lib/lead-form/intake.ts`, its test and `lib/lead-form/import-batch.ts`. Create `docs/n8n-lead-form-contract.md`.

**Interfaces:** Final request replaces `batchId` with required `formId`; other intake inputs/outputs stay unchanged. `LeadFormIntakeInput` receives server-resolved `consentProvenance` instead of `batchId`. Transitional legacy payloads resolve batch evidence; final code removes that branch. Existing `runLeadFormIntake` return union is unchanged.

Required test assertions with the existing route mocks:

```ts
expect(response.status).toBeGreaterThanOrEqual(400); // unknown form
expect(insertLead).not.toHaveBeenCalled();
expect(sendIntakeLink).not.toHaveBeenCalled();
// For a known form with null permission and a forged payload true:
expect(savedLead.consentProvenance.whatsappNamedInConsent).toBeNull();
expect(sendIntakeLink).not.toHaveBeenCalled();
```

Keep the unknown-form and forged-permission cases as separate tests.

- [ ] Add route/intake tests: unknown form returns a controlled configuration error and zero inserts/sends; body `whatsappNamedInConsent: true` cannot override null/false configuration; same leadgenId retried across batchId/formId paths inserts/provisions/sends at most once. Use mocked sender and account creation. Verify failure with `npm test -- app/api/leads/from-lead-form/route.test.ts lib/lead-form/intake.test.ts`.
- [ ] Implement trusted formId resolution, carry evidence into LeadStore, and maintain existing suppression, duplicate, timestamp and estimate/upload link behaviour. Add temporary legacy resolution and prove both contracts work. If both identifiers are supplied, reject ambiguous requests.
- [ ] Document the exact JSON payload and n8n expression mapping for formId; configure server evidence from existing trusted batch data, retaining null as null. Prepare an external mapping diff. Verify the switch using authorised workflow access or user-provided execution evidence, with side-effect-free tests and logs rather than sending a real lead message.
- [ ] Run focused and full tests/lint, commit `feat: decouple n8n intake from lead import batches`. Do not perform contraction until deployed formId requests are proven.

### Task 3: Retire UI, tooling and batch schema

**Files:** Delete `app/admin/lead-imports/page.tsx`, `scripts/import-lead-cohort.ts`, `lib/leads/cohort-import.ts` and import-only tests/helpers after caller search. Modify `package.json`, `lib/admin/nav.ts`, `lib/admin/palette-items.ts`, `lib/admin/tables.ts`, `lib/admin/lead-detail.ts`, lead detail page, store/types, privacy inventory and related tests/docs. Delete `lib/lead-form/import-batch.ts` after legacy adapter removal. Add explicit contraction migration.

**Interfaces:** Final app has no `importBatchId`, `batchId` intake contract, import batch loader, admin import view or cohort import command. Reusable lead-form validation remains if still called; relocate it to lead-form modules rather than leaving an importer behind.

- [ ] Add tests proving formId intake works when the batch table is absent, consent display uses per-lead provenance, and import navigation/command are absent. Migration test asserts the import FK/column/table/dedicated trigger function are gone and leads remain.
- [ ] With Task 2's deployment/switch verified, remove legacy adapters and importer-specific code. Stage the application release before scheduling the destructive migration. Back up retired data and verify evidence counts.
- [ ] Apply tested explicit dependency removal; no blanket CASCADE. Update schema types/privacy/runbooks. Run caller search excluding historical migrations/docs, focused tests, full tests/lint and browser sidebar check. Commit `feat: remove lead import records and tooling`.
