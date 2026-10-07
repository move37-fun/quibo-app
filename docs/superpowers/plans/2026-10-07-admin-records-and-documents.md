# Admin Records and Documents Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove retired admin features and their data, preserve n8n intake, and consolidate uploaded documents across the app.

**Architecture:** Three independently testable plans share a staged rollout. Expand schemas first, switch applications and external callers next, and contract only after deployed compatibility is verified. Keep processing identity and private file access intact.

**Tech Stack:** Next.js 16, React 19, TypeScript, Supabase/PostgreSQL/Storage, Vitest, Playwright, OpenNext on Cloudflare Workers.

**Spec:** `docs/superpowers/specs/2026-10-07-admin-records-and-documents-design.md`

## Global Constraints

- Work on the feature branch, preserve concurrent changes, and open PRs into develop; do not merge or promote automatically.
- Test Supabase is `jrfyfzmvrepjnlefimwm`; production remains read-only.
- Do not introduce removed UTR/NI fields or manually entered statement periods.
- Keep Storage objects private, RLS enabled, API-role grants revoked and service-role access explicit.
- Preserve append-only evidence, all original file indices, truthful TR2 answers and current consent/suppression rules.
- No product dependencies are required. Use existing Base UI shadcn components and semantic tokens.
- Code identifiers use American English; prose follows repository British English. No em dashes in product copy.
- Run tests and lint before commits. Before each implementation PR also run typecheck, build, migration checks and Cloudflare preview where applicable.

## Review Focus

- Shared test schema newer than the checkout: use matching committed readers, never restore dropped identity columns (preflight).
- n8n retry during cutover: no duplicate lead or second outbound message (lead plan, Task 2).
- Link without uploaded files: visible as a pending link, not a document (documents plan, Tasks 2 and 6).
- Same UUID in two legacy parent tables: preserve every distinct batch and processing reference (documents plan, Task 2).
- In-flight parse during backfill: one canonical file, preserved attempt and active-claim exclusion (documents plan, Tasks 3 and 5).

## Preflight and delivery order

- [ ] Read project rules and compare `git status`, current develop commits, migration history and deployed test schema. Create a read-only dependency report at `docs/superpowers/work/2026-10-07-admin-records-preflight.md`: tables, RPCs, constraints, triggers, grants, storage objects and all callers. Integrate required committed schema-contract changes through Git, preserving other work. Verify affected local pages and logs together before proceeding.
- [ ] Establish an isolated database using `supabase start` and `supabase db reset --local`. Create `test/helpers/migration-db.ts` to read `MIGRATION_TEST_DATABASE_URL`, refuse any non-loopback host and require the test database explicitly. Integration tests must fail if this variable is missing in migration verification, not quietly skip. Run `npm test -- test/admin-records-migrations.test.ts test/documents-migrations.test.ts` against local fixtures. Inventory n8n's actual request mapping and trusted form evidence without printing credentials or contacting customers. If access to the workflow is unavailable, prepare its exact mapping change and leave its external switch pending.
- [ ] Execute [return removal](2026-10-07-return-check-removal.md), then [lead imports removal](2026-10-07-lead-import-removal.md), then [document consolidation](2026-10-07-shared-documents.md). Implement additive/compatible stages first; each plan identifies its destructive-stage prerequisite.
- [ ] Keep contraction migrations out of earlier release PRs. Write reviewed contraction SQL under `docs/superpowers/work/` initially, then move it into `supabase/migrations/` only in the later release after the deployed switch is verified. Validate that its timestamp is unique and unapplied.
- [ ] Prepare each stage completely with tests, migration evidence and a reviewable PR. Deployment or merge is a separate action; do not pretend staged rollout occurred by executing several migrations before one app release.

## Cross-plan completion

- [ ] Complete the tests and browser checks in all three plans. Audit the test schema for dangling functions, constraints, views and retired-table references. Preserve migration history and historical audit entries.
- [ ] Regenerate `lib/supabase/database.types.ts` from the verified target schema. Update `.claude/rules/admin-dashboard.md`, `document-intake.md`, `lead-capture.md`, `filing.md`, `privacy.md`, `ops-scripts.md`, relevant README/runbooks and `lib/privacy/erasure-map.ts` without overwriting concurrent edits.
- [ ] Run `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`, `npm run check:american-identifiers`, `npm run check:no-em-dash`, and `npm run preview`. Expected: zero failing checks; inspect existing warnings. Verify the preview login route and an authorised Documents interaction.
- [ ] Final evidence states which releases were implemented versus deployed, whether n8n was switched, and whether contraction was applied. Keep localhost dev running for review. A pending external switch or unapplied contraction means the original request is not yet complete.
