-- Consent provenance: where a lead's consent actually came from.
--
-- Every lead in production is an import. All 28 rows in quibo-live have
-- source = 'Quibo_UK_First20_Leads', ref in ('fb','ig'), session_id null, and arrived
-- in four ops batches — created_at is the IMPORT time, not the capture time. The
-- calculator's own capture screen has produced zero live rows.
--
-- Those rows carry consent = true and a real per-lead consent_at (the Meta lead form's
-- submission time), so we can demonstrate WHEN consent was given. We cannot demonstrate
-- anything else. Nothing on the row distinguishes "ticked the checkbox on calculator
-- screen 3" from "ops set the flag true while pasting a spreadsheet" — that is inferable
-- only from session_id being null, which is undocumented, unenforced, and wrong the
-- moment a cohort is imported by a different route. UK GDPR Art. 7(1) requires the
-- controller to be able to demonstrate consent: who, when, what they were shown, and how.
--
-- Shape: cohort-level facts live once per import in lead_import_batches; `leads` gets
-- thin columns naming its own consent method, carrying the platform's per-lead evidence
-- id, and pointing at its batch. The web capture path keeps working unchanged beyond
-- naming itself explicitly.
--
-- Written server-side via the service-role key (scripts/import-lead-cohort.mjs for
-- batches, lib/leads/store.ts for web captures), which bypasses RLS. RLS is enabled with
-- NO policies and the PostgREST grants are revoked, so anon/authenticated clients cannot
-- reach the new table at all — same stance as leads, lead_notes, payments and
-- admin_audit_log. Idempotent throughout (`if not exists`, pg_constraint guards,
-- existence checks before the backfill) so `db push` succeeds on a fresh or an
-- already-migrated database.
--
-- ---------------------------------------------------------------------------
-- WHY consent_statement IS NULLABLE (and consent_statement_source is not)
-- ---------------------------------------------------------------------------
-- The natural instinct is `consent_statement text not null` — you must know the wording
-- before you may import. But the historical First-20 cohort cannot satisfy that
-- honestly: the Meta/Sheets export has NO consent, privacy or terms column at all, and
-- form_name is already "Quibo_UK_First20_Leads-updated", i.e. the form was edited with
-- no version history available. The wording shown to the earliest leads is not
-- recoverable from what we hold.
--
-- A NOT NULL column would then be satisfied by writing prose about the absence into a
-- field whose contract is "verbatim bytes shown to the data subject" — a compliance
-- record that quietly reads as evidence when it is not. So the absence gets its own
-- vocabulary value instead: consent_statement_source = 'not_captured', with a CHECK
-- making the statement present exactly when the source claims one. Nothing can look
-- verbatim without being verbatim.
--
-- 'not_captured' exists for THIS migration's historical row. The only supported import
-- path (scripts/import-lead-cohort.mjs) accepts 'meta_form_definition' or
-- 'operator_attestation' only, and refuses to run without a statement file — so the
-- "establish the wording first" rule is enforced where imports actually happen.

-- ---------------------------------------------------------------------------
-- lead_import_batches — one row per import
-- ---------------------------------------------------------------------------

create table if not exists public.lead_import_batches (
  id            uuid primary key default gen_random_uuid(),
  imported_at   timestamptz not null default now(),
  -- Operator email, denormalised with NO FK — same reasoning as admin_audit_log.actor_id:
  -- provenance must survive the deletion of the operator's account, and an import can be
  -- run by a script with no profiles row at all.
  imported_by   text not null,
  cohort        text not null,
  platform      text not null,
  -- Platform identifiers, verbatim from the export (Meta prefixes them: "f:", "c:").
  form_id       text,
  form_name     text,
  campaign_id   text,
  campaign_name text,
  -- Verbatim bytes shown to the data subject. Null iff source = 'not_captured'.
  consent_statement        text,
  consent_statement_source text not null,
  privacy_notice_url       text,
  -- Integrity anchor for the file the rows came from.
  export_filename text,
  export_sha256   text,
  row_count       integer not null,
  -- The table is append-only, so a later, better record of the wording cannot overwrite
  -- this row — it is appended as a new row pointing back at the one it corrects. Present
  -- because the First-20 form is already edited ("-updated") and an authoritative form
  -- definition may still be retrievable from Meta.
  supersedes_batch_id uuid references public.lead_import_batches (id),
  notes         text
);

alter table public.lead_import_batches enable row level security;

-- Harden like 20260703080845_revoke_cis_pii_public_grants.sql: there is no anon Supabase
-- client in the codebase, so those grants are pure surplus attack surface.
revoke all on public.lead_import_batches from anon, authenticated;

-- Vocabulary guards. Both are genuinely closed sets, and unlike admin_audit_log.action
-- nothing fail-closed depends on them: a rejected insert here fails an ops import
-- loudly, it does not take a customer-facing or staff-facing read path down.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'lead_import_batches_statement_source_check'
  ) then
    alter table public.lead_import_batches
      add constraint lead_import_batches_statement_source_check
      check (consent_statement_source in (
        'meta_form_definition',
        'operator_attestation',
        'not_captured'
      ));
  end if;

  -- The invariant that keeps an absence from reading as evidence.
  if not exists (
    select 1 from pg_constraint
    where conname = 'lead_import_batches_statement_present_check'
  ) then
    alter table public.lead_import_batches
      add constraint lead_import_batches_statement_present_check
      check (
        (consent_statement_source = 'not_captured' and consent_statement is null)
        or (consent_statement_source <> 'not_captured' and consent_statement is not null)
      );
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'lead_import_batches_row_count_check'
  ) then
    alter table public.lead_import_batches
      add constraint lead_import_batches_row_count_check check (row_count >= 0);
  end if;
end
$$;

-- Read paths: the /admin/lead_import_batches view (newest first) and "which batch is
-- this cohort's?" during an idempotent re-import.
create index if not exists lead_import_batches_imported_at_idx
  on public.lead_import_batches (imported_at desc);
create index if not exists lead_import_batches_cohort_idx
  on public.lead_import_batches (cohort);
-- FK-covering, per 20260703080909_add_fk_covering_indexes.sql.
create index if not exists lead_import_batches_supersedes_idx
  on public.lead_import_batches (supersedes_batch_id);

-- ---------------------------------------------------------------------------
-- Append-only, enforced
-- ---------------------------------------------------------------------------
-- Same argument as admin_audit_log: the service role bypasses RLS, so the client that
-- writes provenance can rewrite it, and provenance that can be quietly edited after the
-- fact is not evidence of anything. Correcting a batch means appending a superseding row
-- (supersedes_batch_id), never mutating history.
create or replace function public.tg_lead_import_batches_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception
    'lead_import_batches is append-only: % is not permitted', tg_op
    using hint = 'Insert a superseding row (supersedes_batch_id) instead of altering history.';
end;
$$;

drop trigger if exists lead_import_batches_append_only on public.lead_import_batches;
create trigger lead_import_batches_append_only
  before update or delete on public.lead_import_batches
  for each statement execute function public.tg_lead_import_batches_append_only();

-- Runs only as a trigger — nobody should call it over the REST API.
revoke all on function public.tg_lead_import_batches_append_only()
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- leads: how consent was obtained
-- ---------------------------------------------------------------------------

-- Deliberately added NULLABLE and with NO DEFAULT. `add column ... default 'web_form'`
-- fills existing rows with the default, which would stamp the 28 imported rows as
-- web-captured — writing the exact untruth this migration exists to remove. The default
-- is attached below, AFTER the backfill has classified what is already there.
alter table public.leads
  add column if not exists consent_method text;

-- One-time classification of rows that predate the column. This heuristic
-- (campaign-shaped source + no browser session + a paid-social ref) is the only
-- evidence those rows carry, and it is used HERE ONCE and never again: every later
-- write names its own method explicitly (lib/leads/store.ts requires it).
update public.leads
   set consent_method = 'meta_lead_form'
 where consent_method is null
   and session_id is null
   and ref in ('fb', 'ig')
   and source = 'Quibo_UK_First20_Leads';

-- Anything else that predates the column came through the calculator's capture form.
update public.leads
   set consent_method = 'web_form'
 where consent_method is null;

-- Now it is safe to attach the default. It is REQUIRED for the deploy gap the other
-- leads migrations call out: the currently-live worker does not write this column yet and
-- must keep inserting, and a web capture is the only thing that worker does.
alter table public.leads
  alter column consent_method set default 'web_form';
alter table public.leads
  alter column consent_method set not null;

-- Platform's own per-lead identifier for the consent event (for Meta lead ads, the
-- leadgen id). Null for web captures, where the evidence is our own row.
alter table public.leads
  add column if not exists consent_evidence_ref text;

-- Which version of OUR wording the subbie was shown. Only meaningful for web captures;
-- imports record the wording on their batch instead (see the header).
alter table public.leads
  add column if not exists consent_statement_version text;

-- ON DELETE RESTRICT (not SET NULL): a batch must not be removable out from under the
-- rows whose provenance it is. Belt-and-braces — the append-only trigger already rejects
-- DELETE — but it documents the intent at the reference itself.
alter table public.leads
  add column if not exists import_batch_id uuid
    references public.lead_import_batches (id) on delete restrict;

do $$
begin
  -- A CHECK on the vocabulary, matching leads_status_check and deliberately unlike
  -- admin_audit_log.action (which is bare text because a rejected write there takes
  -- fail-closed admin file access down). Neither concern applies: a typo'd consent
  -- method misrepresents the LEGAL BASIS for holding someone's data, and nothing
  -- fail-closed reads it. App-side source of truth: lib/leads/consent-method.ts —
  -- keep the two in lockstep when adding a method.
  if not exists (
    select 1 from pg_constraint where conname = 'leads_consent_method_check'
  ) then
    alter table public.leads
      add constraint leads_consent_method_check check (consent_method in (
        'web_form',
        'meta_lead_form'
      ));
  end if;
end
$$;

-- The idempotency key for re-imports: one lead per platform consent event. Partial, so
-- the unlimited web captures (all null) do not collide with each other. Same guarantee
-- as whatsapp_messages.twilio_sid — re-running an import inserts nothing new.
create unique index if not exists leads_consent_evidence_ref_key
  on public.leads (consent_evidence_ref)
  where consent_evidence_ref is not null;

-- FK-covering, per 20260703080909_add_fk_covering_indexes.sql.
create index if not exists leads_import_batch_id_idx
  on public.leads (import_batch_id);

-- ---------------------------------------------------------------------------
-- Historical batch row for the First-20 cohort
-- ---------------------------------------------------------------------------
-- Attaches the already-classified rows to a batch that records what we can honestly
-- say about their consent. NOTE what is deliberately absent: no per-lead data. Pairing
-- the 28 Meta leadgen ids to rows requires their email addresses, and a committed
-- migration must never carry customer PII. consent_evidence_ref is backfilled instead by
-- running scripts/import-lead-cohort.mjs against the same export (its adoption path).
--
-- Guarded by an existence check so this is a no-op on a fresh or dev database that has
-- no such rows — no orphan batch describing an import that never happened.
do $$
declare
  v_batch uuid;
  v_rows  integer;
begin
  select count(*) into v_rows
    from public.leads
   where consent_method = 'meta_lead_form'
     and import_batch_id is null;

  if v_rows = 0 then
    return;
  end if;

  select id into v_batch
    from public.lead_import_batches
   where cohort = 'Quibo_UK_First20_Leads'
     and form_id = 'f:1729194535073016'
   limit 1;

  if v_batch is null then
    insert into public.lead_import_batches (
      imported_by,
      cohort,
      platform,
      form_id,
      form_name,
      campaign_id,
      campaign_name,
      consent_statement,
      consent_statement_source,
      export_filename,
      row_count,
      notes
    ) values (
      'gabriel@move37.fun',
      'Quibo_UK_First20_Leads',
      'meta_lead_ads',
      'f:1729194535073016',
      'Quibo_UK_First20_Leads-updated',
      'c:52519109799940',
      'Quibo_UK_First20_Leads',
      -- Null: the wording was not captured. See the header for why this is not prose.
      null,
      'not_captured',
      'Quibo_UK_First20_Leads - facebook_leads.csv',
      v_rows,
      'Reconstructed after the fact from the Meta/Sheets export, which reconciles 1:1 '
      'with these rows (fb=22, ig=6 matching leads.ref). consent_at on each row is the '
      'export''s created_time, i.e. the real form-submission moment. The export carries '
      'NO consent, privacy or terms column, and form_name is already "-updated" with no '
      'version history available, so the verbatim wording shown to these leads is not '
      'recoverable from what we hold. If Meta''s form definition is retrieved later, '
      'append a superseding row (supersedes_batch_id) rather than editing this one.'
    )
    returning id into v_batch;
  end if;

  update public.leads
     set import_batch_id = v_batch
   where consent_method = 'meta_lead_form'
     and import_batch_id is null;
end
$$;

-- ---------------------------------------------------------------------------
-- Documentation
-- ---------------------------------------------------------------------------

comment on table public.lead_import_batches is
  'One row per imported lead cohort: where the leads came from, what consent wording '
  'they were shown, which export file they were read from, and who ran the import. '
  'Server-only: written via the service role from scripts/import-lead-cohort.mjs; RLS on '
  'with no policies and grants revoked block client access; an append-only trigger '
  'rejects UPDATE and DELETE. Holds no customer PII — per-lead identifiers live on '
  'leads.consent_evidence_ref.';

comment on column public.lead_import_batches.imported_by is
  'Email of whoever ran the import, denormalised at write time. Deliberately NOT a '
  'foreign key so provenance survives the operator''s account being deleted, and so a '
  'script with no profiles row can still record who ran it.';
comment on column public.lead_import_batches.cohort is
  'The cohort/campaign name the leads belong to, e.g. Quibo_UK_First20_Leads. Matches '
  'leads.source for rows in this batch (see the standing note that leads.source holds '
  'the campaign name for imported leads, not a calculator slug).';
comment on column public.lead_import_batches.platform is
  'Where the consent was collected, e.g. meta_lead_ads. Free text: an unknown platform '
  'should be recordable the first time we import from it, not rejected.';
comment on column public.lead_import_batches.consent_statement is
  'The VERBATIM wording shown to the data subject — bytes, not a paraphrase. Null if and '
  'only if consent_statement_source is ''not_captured''; the CHECK enforces it, so an '
  'absence can never be dressed up as evidence.';
comment on column public.lead_import_batches.consent_statement_source is
  'How the wording was obtained: ''meta_form_definition'' (authoritative, read from the '
  'platform), ''operator_attestation'' (a human states what the form said), or '
  '''not_captured'' (unavailable — statement must then be null). The import script '
  'accepts only the first two.';
comment on column public.lead_import_batches.export_sha256 is
  'SHA-256 of the export file the rows were read from, so the source can be shown to be '
  'the same file later. Null for batches reconstructed after the fact.';
comment on column public.lead_import_batches.row_count is
  'How many leads this batch accounts for. Fixed at insert — the table is append-only, '
  'so a later import is a new batch, never an edit to this count.';
comment on column public.lead_import_batches.supersedes_batch_id is
  'Set when this row exists to correct an earlier batch (typically to record wording '
  'that was unavailable at import time). The append-only trigger means correction is '
  'always an append, never an overwrite.';

comment on column public.leads.consent_method is
  'How this lead''s consent was obtained: ''web_form'' (the calculator capture step) or '
  '''meta_lead_form'' (a Meta lead-ads form, imported). CHECK-constrained; mirrored by '
  'lib/leads/consent-method.ts — change both. Server-determined, never read from a '
  'request body.';
comment on column public.leads.consent_evidence_ref is
  'The platform''s own identifier for the consent event (Meta leadgen id). Uniquely '
  'indexed where present, which is what makes re-importing a cohort idempotent. Null for '
  'web captures, where this row is itself the record.';
comment on column public.leads.consent_statement_version is
  'Which version of OUR consent wording the user was shown (see '
  'config/consent-statements.ts). A version key rather than a byte snapshot because our '
  'wording lives in git; imported cohorts snapshot the platform''s wording on their '
  'batch instead, since it cannot be re-read historically.';
comment on column public.leads.import_batch_id is
  'The lead_import_batches row carrying this lead''s cohort-level provenance. Null for '
  'organic web captures. ON DELETE RESTRICT — a batch must never be removable out from '
  'under the rows it evidences.';
