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

Persistence is behind [lib/leads/store.ts](lib/leads/store.ts) `LeadStore`. `getLeadStore()` (server-side) returns the right implementation: a `SupabaseLeadStore` (inserts into the `leads` table via the service-role client) when Supabase is configured, otherwise the `memoryLeadStore` in-memory stub for local dev/tests — call sites never branch on the implementation. Both require `consent`, and `Lead.taxYear` is **required at the type level** (see below). The capture form POSTs to [app/api/leads/route.ts](app/api/leads/route.ts), which calls `getLeadStore().save()`. The capture step lives in [components/Calculator.tsx](components/Calculator.tsx) (the three "screens" — landing widget, inputs+result, capture — are steps within that one client component). Schema lives in [supabase/migrations/](supabase/migrations/); see [docs/deployment.md](docs/deployment.md) for the live/test project setup.

### The tax year is mandatory (since 12 Aug 2026)

`leads.tax_year` shipped nullable as display-only metadata; [20260812120000_leads_tax_year_not_null.sql](../../supabase/migrations/20260812120000_leads_tax_year_not_null.sql) made it **NOT NULL with no default**, enforced in three places that can't disagree:

- **Type** — `Lead.taxYear` is `string`, not `string | undefined`, so a call site with no year is a compile error rather than a silent null.
- **API** — `/api/leads` 400s a body whose `taxYear` isn't in `TAX_YEAR_OPTIONS`, via the shared `isTaxYearOption` predicate ([config/tax-rates.ts](../../config/tax-rates.ts)) that [lib/calculator/resume.ts](../../lib/calculator/resume.ts) also validates restored sessions against. **Validated, not trimmed-and-trusted** — the same treatment `taxRegion` gets, because the year decides which year's *rules* a claim runs under: the admin categorise route stamps it onto every `categorise_proposals` row and `lib/recompute` refuses a year it holds no signed-off figures for. Padded and non-string values are rejected too, and this is covered by [app/api/leads/route.test.ts](../../app/api/leads/route.test.ts).
- **Column** — NOT NULL, and deliberately **no default**: a default would let a future writer that forgets the column satisfy the constraint silently, which is the exact failure (accepted at capture, unworkable later) the change closes.

Why the 400 matters more than it looks: without it a missing year would reach the insert, fail NOT NULL, and surface as "Could not save your details. Please try again." on a form the subbie filled in correctly — the lead lost with nothing naming the problem.

**What the backfill asserts.** The migration stamps `'2025/26'` on the rows that had no year — **28 on quibo-live, 12 on quibo-test, every one of them an imported Meta lead-ads row** that never saw the calculator's year selector, so never told us a year. That is an assumption made on an explicit product call ("it doesn't matter" for this cohort — captured mid-2026, and 2025/26 is what they'd be claiming for), *not* a recovered answer. It is hardcoded in SQL and must **not** be rolled forward when `TAX_YEAR` changes: it is a historical stamp. [scripts/import-lead-cohort.ts](../../scripts/import-lead-cohort.ts) now writes `TAX_YEAR` for the same reason and stays in step with it — there is deliberately **no `--tax-year` flag**, since nobody importing a cohort knows the per-lead answer either, and an ops-supplied year would read as the subbie's answer without being one.

### Consent provenance (how consent was obtained, not just that it was)

`consent = true` on its own can't be defended — UK GDPR Art. 7(1) requires showing **who, when, what they were shown, and how**. Note that **every** production lead so far is an *import* (all 28 quibo-live rows are the `Quibo_UK_First20_Leads` Meta cohort; the calculator's own capture step has produced zero live rows), so this is the normal path, not an edge case.

- **`leads.consent_method`** — `web_form` | `meta_lead_form`, CHECK-constrained and mirrored by [lib/leads/consent-method.ts](lib/leads/consent-method.ts) (**change both**). **Server-determined and never read from a request body**: `/api/leads` hardcodes `web_form`, so a caller can't claim its consent came from a lead-ads form it never saw. Plus `consent_evidence_ref` (the platform's own per-lead id — **uniquely indexed where non-null, which is what makes re-importing idempotent**), `consent_statement_version`, and `import_batch_id`.
- **`leads.source` vs `leads.campaign`** — `source` is the originating **journey** (the calculator slug for a web capture, or `IMPORTED_SOURCE` = `'meta_lead_ads'` for an import, which never saw a calculator); `campaign` is the **cohort name** (`Quibo_UK_First20_Leads`), null for web captures. They were **one overloaded column** until [supabase/migrations/20260730130000_split_lead_campaign_from_source.sql](../../supabase/migrations/20260730130000_split_lead_campaign_from_source.sql) — the calculator wrote the slug, the importer wrote the campaign name, so the column's own `COMMENT` was false for every production row. `campaign` is **denormalised onto the row on purpose** even though `lead_import_batches` holds the authoritative cohort record: the importer's **adopt** path scopes email matching to one cohort, and its targets are by definition rows with no `import_batch_id` yet, so there is nothing to join to (same class of reason as `admin_audit_log.actor_email`). Collapsing them back would let one Meta cohort's export adopt another's rows. Like `consent_method`, `campaign` is **never read from a request body** — `/api/leads` doesn't accept it.
- **`lead_import_batches`** — cohort-level provenance recorded **once per import**: form/campaign ids, the **verbatim** consent wording, export filename + SHA-256, `imported_by`, `row_count`. **Append-only (trigger-enforced)** and RLS-on/no-policies like every other table; a correction is a new row via `supersedes_batch_id`, never an edit. `consent_statement` is nullable *only* alongside `consent_statement_source = 'not_captured'` (CHECK-paired) — so an absence can never be dressed up as verbatim evidence.
- **Imports go through [scripts/import-lead-cohort.ts](scripts/import-lead-cohort.ts)** (`npm run import:lead-cohort`, `tsx`), which **refuses to run without the provenance arguments** — that refusal is the fix-at-cause, since the First-20 cohort was imported by ad-hoc SQL and that's exactly how 28 rows ended up unattributable. It also requires `--yes` for a real write and prints the target host first. Idempotent: skip / **adopt** (stamp an existing pre-provenance row) / insert. **`--batch-id` backfills into an existing batch** instead of minting one — that's the mode for the historical First-20 rows, which already have a batch and need only their evidence ids; it takes no wording args (the batch is append-only, so restating wording means a *superseding* row) and aborts on an insert, since the batch's `row_count` couldn't be corrected. Mapping is pure + tested in [lib/leads/cohort-import.ts](lib/leads/cohort-import.ts) (with [lib/csv/parse.ts](lib/csv/parse.ts) — the export has quoted fields with **embedded newlines**, so a naive split shears rows).
- **Web wording is versioned** in [config/consent-statements.ts](config/consent-statements.ts) (distinct from [config/consent.ts](config/consent.ts), which is cookie/PECR). Our copy lives in git so a version key suffices; a third-party form can't be re-read historically, so imports snapshot bytes instead. The interim wording still awaits legal sign-off — **bump the version, don't edit the text in place**.
- **The WhatsApp channel opt-in is a SEPARATE, three-state record.** `leads.whatsapp_opt_in`
  is nullable with no default: `NULL` = *never asked* (every pre-existing row and every
  import), `true` = opted in, `false` = declined. The distinction is load-bearing — a
  `NOT NULL DEFAULT false` would recast people who were never asked as people who refused.
  `whatsappOptIn` **is** read from the request body (unlike `consent_method` and `campaign`)
  because it is the subbie's own answer, but only a real boolean counts: an absent or
  malformed field stays `undefined`, never `false`. Its wording version
  (`WHATSAPP_OPT_IN_STATEMENT`, versioned independently of `WEB_CONSENT_STATEMENT`) is
  server-determined and stamped for a **decline** as well as an agreement. Enforced at
  `POST /api/admin/whatsapp/send`, which refuses **only** an explicit `false` — 403
  `whatsapp_opt_in_declined`, audited as `denied` — and only on the WhatsApp channel, since
  the main statement already covers "phone, text or email". The route resolves the lead by
  matching every row against **either** the supplied lead id **or** the normalised phone
  number, and **a recorded decline on any matched row wins** over an ambiguous match: wrongly
  refusing costs a visible, escalatable blocked message, while wrongly sending to someone who
  declined is an unrecoverable breach.
- Read it at `/admin/lead-imports` and on the lead detail's **Consent & provenance** card.
- **Known limit, deliberately recorded rather than papered over:** the First-20 batch is `not_captured`. The export has no consent column at all, and the form is already named `-updated` with no version history, so the wording those leads saw isn't recoverable.
- **Not built:** consent **withdrawal**. The privacy page promises "withdraw your consent at any time" and there is no mechanism — see [docs/consent-withdrawal.md](docs/consent-withdrawal.md).

## Traps

Moved out of CLAUDE.md's running corrections list so they load with the code they
concern rather than in every session. Same rules apply: append a new one here when it
belongs to this area.

- **Writing a `leads` row from anywhere that doesn't set `tax_year`** — it is NOT NULL with **no default** since [20260812120000](../../supabase/migrations/20260812120000_leads_tax_year_not_null.sql), so an insert that omits it doesn't get a fallback, it *fails*. `Lead` makes that a compile error for anything going through `LeadStore`, but the importer bypasses the store and writes columns by hand (that's how it omitted the column for years), and so would any future ops script or ad-hoc SQL — the same seam that produced the 28 unattributable-consent rows. At capture the failure is silent-ish and expensive: a 500 rendered to the subbie as "Could not save your details" on a correctly filled form. **Do not "fix" it by adding a column default** — that reinstates the accepted-then-unworkable lead the constraint exists to prevent; set the year explicitly, and if you genuinely have no answer, use `TAX_YEAR` and say in a comment that it's an assumption.

- **Reading `leads.source` as the campaign (or as the calculator slug) without checking which writer made the row** — it used to be *both*: the web capture wrote the slug, the importer wrote the campaign name, so the column's own `COMMENT` was a false statement for every production row and a `group by source` mixed two vocabularies. Since [20260730130000](supabase/migrations/20260730130000_split_lead_campaign_from_source.sql) they're split — `source` = journey (slug \| `'meta_lead_ads'`), `campaign` = cohort name. Query `campaign` for cohort reporting, and never re-fold one into the other: the importer's adopt path scopes email matching on `campaign`, so collapsing them would let one Meta cohort's export adopt another's rows (and, on a live run against unstamped rows, insert duplicates instead).
