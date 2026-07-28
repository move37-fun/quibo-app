# Consent provenance for imported lead cohorts — design

**Date:** 28 Jul 2026 · **Status:** implemented (this branch) · **Follow-up:**
[docs/consent-withdrawal.md](../../consent-withdrawal.md)

## Problem

Every lead in production is an import. All 28 rows in `quibo-live` carry
`source = 'Quibo_UK_First20_Leads'`, `ref` in (`fb`, `ig`) and `session_id IS NULL`, and
arrived in four ops batches — `created_at` is the *import* moment, not the capture moment.
The calculator's own capture step has produced zero live rows.

Those rows carry `consent = true` and a genuine per-lead `consent_at` (the Meta form's
submission time), so **when** is demonstrable. Nothing else is. No column distinguishes
"ticked the checkbox on calculator screen 3" from "an operator set the flag while pasting a
spreadsheet"; the only signal is `session_id IS NULL`, which is undocumented, unenforced,
and wrong the moment a cohort arrives by another route.

UK GDPR Art. 7(1) requires the controller to *demonstrate* consent: who, when, what they
were shown, and how. We could show one of four.

## What the source actually contains

The Meta → Sheets export (`Quibo_UK_First20_Leads - facebook_leads.csv`) reconciles 1:1
with the database: 28 rows, 28 distinct lead ids, `fb`=22 / `ig`=6 matching the `ref`
split exactly. Verified during design:

- **A per-lead evidence id exists** — Meta's `id` (e.g. `l:1381169857194342`), unique per
  lead. Nothing like it was stored, which is why "is this row already imported?" was
  answerable only by eyeballing names.
- **Cohort identity is uniform** — `form_id` `f:1729194535073016`, `form_name`
  `Quibo_UK_First20_Leads-updated`, `campaign_id` `c:52519109799940`, one adset, three ads.
  One row of facts, repeated 28 times.
- **UTC-normalising `created_time` reproduces the stored `consent_at` exactly**, to the
  second. The export mixes offsets (`+02:00` and `-05:00`), so normalisation is
  correctness, not cosmetics.
- **The connector tags identifiers** — `l:` lead, `f:` form, `c:` campaign, `p:` phone.
- **There is no consent, privacy or terms column at all.** `consent = true` on those rows
  rests on the Meta form's own privacy-link and disclaimer design, not on anything we
  captured.
- **The form was edited** (`-updated`) with no version history in the export, so the wording
  shown to the earliest leads is not recoverable from what we hold.

## Decision

Cohort facts recorded **once per import**; `leads` gets thin columns naming its own consent
method, carrying the platform's per-lead evidence id, and pointing at its batch. The web
capture path keeps working, changed only to name itself explicitly.

Two alternatives were considered and rejected. **Per-lead columns only** duplicates the
cohort facts (form, wording, export, importer) across every row of every future cohort and
leaves nowhere to snapshot the form as it existed. **A general `consent_records` event
ledger** is the most complete answer and handles withdrawal, but makes
`leads.consent`/`consent_at` derived — two sources of truth unless the live capture path
migrates too, which is more than this problem needs while there is exactly one consent per
lead. It is written up as a follow-up instead.

### Schema

`lead_import_batches` — append-only (trigger-enforced), RLS on with no policies, grants
revoked. Holds `cohort`, `platform`, form/campaign ids, `consent_statement`,
`consent_statement_source`, `privacy_notice_url`, `export_filename`, `export_sha256`,
`row_count`, `imported_by`, `supersedes_batch_id`, `notes`. No customer PII.

`leads` gains `consent_method` (CHECK-constrained), `consent_evidence_ref`,
`consent_statement_version`, `import_batch_id`.

Four decisions inside that worth their reasoning:

1. **`consent_statement` is nullable, `consent_statement_source` is not.** The instinct is
   `NOT NULL` — establish the wording before you import. But the historical cohort cannot
   satisfy that honestly, and a `NOT NULL` column would then be satisfied by writing prose
   about the absence into a field whose contract is *verbatim bytes shown to the data
   subject*. That is a compliance record that reads as evidence while being commentary. So
   the absence gets its own vocabulary value (`not_captured`), CHECK-paired so the
   statement is present exactly when the source claims one. `not_captured` exists for the
   historical row only — the import script does not accept it.
2. **`consent_method` is added nullable with no default, backfilled, and only then given a
   default.** `ADD COLUMN ... DEFAULT 'web_form'` fills existing rows, which would stamp
   the 28 imported rows as web-captured — writing the exact untruth being removed. The
   default is attached afterwards because it is needed for the deploy gap (the live worker
   doesn't write the column yet, and web capture is the only thing it does).
3. **A CHECK on `consent_method`, unlike `admin_audit_log.action`.** That table's
   vocabulary is bare text because a rejected write there takes fail-closed admin file
   access down. Neither concern applies here, and a typo'd consent method misrepresents the
   legal basis for holding someone's data.
4. **A partial unique index on `consent_evidence_ref`** makes re-import idempotent — the
   same guarantee `whatsapp_messages.twilio_sid` gives the WhatsApp backfill.

### Import path

`scripts/import-lead-cohort.ts` (`npm run import:lead-cohort`, run with `tsx`) is the only
supported way to import, and **refuses to run without** `--cohort`, `--platform`,
`--imported-by`, `--consent-statement-file` and `--consent-statement-source`. That refusal
is the substance of the fix: the First-20 cohort was imported by ad-hoc SQL, so provenance
was optional, so it was omitted. Making it a required input means the gap cannot reopen
through ordinary use — it stops being a matter of remembering.

Also: it prints the target Supabase host before writing and requires `--yes` for a real run
(the difference between test and live is one env var, and this script writes customer
records); it verifies `--cohort` matches the export's `campaign_name` rather than
mislabelling the batch; and it rejects a file mixing two forms rather than splitting it,
because one batch row describes one form and one wording.

Idempotence is three-way: **skip** an already-stored evidence id, **adopt** an existing row
that has none (matched by email *within the same cohort* — matching across cohorts could
hijack an unrelated lead sharing an address), or **insert**. Adoption is how the historical
28 get their evidence ids without putting customer emails in a committed migration; it
writes provenance only and never overwrites contact details or `consent_at`.

Mapping and the skip/adopt/insert decision are pure and unit-tested in
`lib/leads/cohort-import.ts`, with a tested RFC 4180 reader in `lib/csv/parse.ts` — the
export's reply-body columns contain commas, escaped quotes *and* embedded newlines, so a
line-oriented split shears rows and shifts every later column.

### Web wording

`config/consent-statements.ts` holds the capture-step wording with a version id, recorded
on the lead as `consent_statement_version`. The copy moved out of `Calculator.tsx`
byte-identically (rendered output unchanged) and still carries its
`TODO(consent-copy): interim wording — get legal sign-off`. Asymmetry with imports is
deliberate: our wording lives in git, so a version key *is* the record; a third-party form
cannot be re-read historically, so it needs bytes.

### Reading it

`/admin/lead-imports` lists batches; the lead detail's **Consent & provenance** card shows
method, given-at, statement version, evidence id and, for imports, the batch's form,
wording, importer and export hash. The consent fields moved out of the Contact & capture
summary so there is one place answering "what are we relying on to hold this person's
data", not two.

## Known limits, recorded not hidden

- **The First-20 batch is `not_captured`.** No consent column in the export, and the form is
  already `-updated` with no version history, so the wording those 28 leads saw is not
  recoverable. If Meta's form definition is retrieved later, append a superseding row
  (`supersedes_batch_id`) rather than editing history.
- **`imported_by` on the historical batch is an attestation**, not an observation — nothing
  recorded who ran the original ad-hoc imports.
- **Withdrawal is unrecorded.** Out of scope by agreement; see
  [docs/consent-withdrawal.md](../../consent-withdrawal.md), which also notes that a
  withdrawn-and-deleted lead could be silently resurrected by a later re-import.
