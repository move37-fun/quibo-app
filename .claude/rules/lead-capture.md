---
paths:
  - "lib/leads/**"
  - "app/api/leads/**"
  - "config/consent*.ts"
  - "scripts/import-lead-cohort.ts"
  - "lib/csv/**"
  - "supabase/migrations/*lead*"
---

# Lead Capture

> Deep-reference detail moved out of [CLAUDE.md](../../CLAUDE.md) to keep it lean.
> Paths below are relative to this file (`.claude/rules/`), i.e. `../../` is the repo root.
> **Scoped:** the `paths` frontmatter means this file loads only when Claude works with the
> matching files, instead of in every session.

Persistence is behind [lib/leads/store.ts](lib/leads/store.ts) `LeadStore`. `getLeadStore()` (server-side) returns the right implementation: a `SupabaseLeadStore` (inserts into the `leads` table via the service-role client) when Supabase is configured, otherwise the `memoryLeadStore` in-memory stub for local dev/tests — call sites never branch on the implementation. Both require `consent`. The capture form POSTs to [app/api/leads/route.ts](app/api/leads/route.ts), which calls `getLeadStore().save()`. The capture step lives in [components/Calculator.tsx](components/Calculator.tsx) (the three "screens" — landing widget, inputs+result, capture — are steps within that one client component). Schema lives in [supabase/migrations/](supabase/migrations/); see [docs/deployment.md](docs/deployment.md) for the live/test project setup.

### Consent provenance (how consent was obtained, not just that it was)

`consent = true` on its own can't be defended — UK GDPR Art. 7(1) requires showing **who, when, what they were shown, and how**. Note that **every** production lead so far is an *import* (all 28 quibo-live rows are the `Quibo_UK_First20_Leads` Meta cohort; the calculator's own capture step has produced zero live rows), so this is the normal path, not an edge case.

- **`leads.consent_method`** — `web_form` | `meta_lead_form`, CHECK-constrained and mirrored by [lib/leads/consent-method.ts](lib/leads/consent-method.ts) (**change both**). **Server-determined and never read from a request body**: `/api/leads` hardcodes `web_form`, so a caller can't claim its consent came from a lead-ads form it never saw. Plus `consent_evidence_ref` (the platform's own per-lead id — **uniquely indexed where non-null, which is what makes re-importing idempotent**), `consent_statement_version`, and `import_batch_id`.
- **`leads.source` vs `leads.campaign`** — `source` is the originating **journey** (the calculator slug for a web capture, or `IMPORTED_SOURCE` = `'meta_lead_ads'` for an import, which never saw a calculator); `campaign` is the **cohort name** (`Quibo_UK_First20_Leads`), null for web captures. They were **one overloaded column** until [supabase/migrations/20260730130000_split_lead_campaign_from_source.sql](../../supabase/migrations/20260730130000_split_lead_campaign_from_source.sql) — the calculator wrote the slug, the importer wrote the campaign name, so the column's own `COMMENT` was false for every production row. `campaign` is **denormalised onto the row on purpose** even though `lead_import_batches` holds the authoritative cohort record: the importer's **adopt** path scopes email matching to one cohort, and its targets are by definition rows with no `import_batch_id` yet, so there is nothing to join to (same class of reason as `admin_audit_log.actor_email`). Collapsing them back would let one Meta cohort's export adopt another's rows. Like `consent_method`, `campaign` is **never read from a request body** — `/api/leads` doesn't accept it.
- **`lead_import_batches`** — cohort-level provenance recorded **once per import**: form/campaign ids, the **verbatim** consent wording, export filename + SHA-256, `imported_by`, `row_count`. **Append-only (trigger-enforced)** and RLS-on/no-policies like every other table; a correction is a new row via `supersedes_batch_id`, never an edit. `consent_statement` is nullable *only* alongside `consent_statement_source = 'not_captured'` (CHECK-paired) — so an absence can never be dressed up as verbatim evidence.
- **Imports go through [scripts/import-lead-cohort.ts](scripts/import-lead-cohort.ts)** (`npm run import:lead-cohort`, `tsx`), which **refuses to run without the provenance arguments** — that refusal is the fix-at-cause, since the First-20 cohort was imported by ad-hoc SQL and that's exactly how 28 rows ended up unattributable. It also requires `--yes` for a real write and prints the target host first. Idempotent: skip / **adopt** (stamp an existing pre-provenance row) / insert. **`--batch-id` backfills into an existing batch** instead of minting one — that's the mode for the historical First-20 rows, which already have a batch and need only their evidence ids; it takes no wording args (the batch is append-only, so restating wording means a *superseding* row) and aborts on an insert, since the batch's `row_count` couldn't be corrected. Mapping is pure + tested in [lib/leads/cohort-import.ts](lib/leads/cohort-import.ts) (with [lib/csv/parse.ts](lib/csv/parse.ts) — the export has quoted fields with **embedded newlines**, so a naive split shears rows).
- **Web wording is versioned** in [config/consent-statements.ts](config/consent-statements.ts) (distinct from [config/consent.ts](config/consent.ts), which is cookie/PECR). Our copy lives in git so a version key suffices; a third-party form can't be re-read historically, so imports snapshot bytes instead. The interim wording still awaits legal sign-off — **bump the version, don't edit the text in place**.
- Read it at `/admin/lead-imports` and on the lead detail's **Consent & provenance** card.
- **Known limit, deliberately recorded rather than papered over:** the First-20 batch is `not_captured`. The export has no consent column at all, and the form is already named `-updated` with no version history, so the wording those leads saw isn't recoverable.
- **Not built:** consent **withdrawal**. The privacy page promises "withdraw your consent at any time" and there is no mechanism — see [docs/consent-withdrawal.md](docs/consent-withdrawal.md).

## Traps

Moved out of CLAUDE.md's running corrections list so they load with the code they
concern rather than in every session. Same rules apply: append a new one here when it
belongs to this area.

- **Reading `leads.source` as the campaign (or as the calculator slug) without checking which writer made the row** — it used to be *both*: the web capture wrote the slug, the importer wrote the campaign name, so the column's own `COMMENT` was a false statement for every production row and a `group by source` mixed two vocabularies. Since [20260730130000](supabase/migrations/20260730130000_split_lead_campaign_from_source.sql) they're split — `source` = journey (slug \| `'meta_lead_ads'`), `campaign` = cohort name. Query `campaign` for cohort reporting, and never re-fold one into the other: the importer's adopt path scopes email matching on `campaign`, so collapsing them would let one Meta cohort's export adopt another's rows (and, on a live run against unstamped rows, insert duplicates instead).
