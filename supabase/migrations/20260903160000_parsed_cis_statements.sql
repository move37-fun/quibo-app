-- Parsed CIS payment-and-deduction statements — the output of the AI parse transport
-- for the CIS side, mirroring parsed_statements for bank statements.
--
-- A SEPARATE TABLE, NOT A SHARED ONE. parsed_statements.batch_id is documented as "the
-- bank_statement_uploads batch", and seventeen non-test modules read that table or its
-- store -- including lib/case-status/store.ts and app/dashboard/page.tsx, which decide
-- what a CUSTOMER sees about their own case. A CIS row there would carry a `parsed`
-- jsonb of a different shape (ParsedCisStatement has no transactions) and a recon_code
-- from a different vocabulary, with no discriminator for those readers to notice. Two
-- tables make the two unmixable by construction.
--
-- ONE ROW PER FILE, not per submission: a submission can be partial, and the per-file
-- row is what tells an operator WHICH statement failed and why.
--
-- FAILURES ARE STORED, WITH THEIR CODE. A failed reconciliation is a finding, not an
-- absence -- for CIS the discrepancy is very often the exact gap between the printed
-- liable amount and gross minus materials, which is what lets someone find the misread.
--
-- THE RAW MODEL TEXT IS NOT STORED. The validated structure plus the recon code answers
-- every question it would, without doubling the retention surface.
--
-- Append-only, like parsed_statements and admin_audit_log: a re-parse writes a NEW row,
-- so the history of what was sent and what came back stays intact.
--
-- No FK on lead_id, following admin_audit_log: history should not be nullable from under
-- us by a delete elsewhere. That is also why lib/privacy/erasure-map.ts declares this
-- table `explicit` -- nothing cascades here, so erasure must delete it by hand.
create table if not exists public.parsed_cis_statements (
  id uuid primary key default gen_random_uuid(),

  -- The cis_documents submission this file belongs to.
  document_id uuid not null,

  -- Denormalised for querying by lead without a join. No FK, deliberately.
  lead_id uuid,

  -- Which object in the private `cis-statements` bucket this row describes.
  file_path text not null,

  -- 'reconciled' = passed its two deduction identities; 'failed' = did not.
  outcome text not null check (outcome in ('reconciled', 'failed')),

  -- The CisReconCode when failed (liable_mismatch | deduction_mismatch |
  -- implausible_rate | materials_exceed_gross | missing_figures |
  -- declared_unreadable), or a transport-stage reason. Null when reconciled.
  -- No CHECK constraint: a vocabulary drift here would take the parse route down, and
  -- the TS union in lib/statement-parse/types.ts is the source of truth.
  recon_code text,

  -- Operator-facing diagnostic. NEVER file contents. MAY name a transcribed figure (a
  -- liable-mismatch issue quotes the printed amounts), which is acceptable in this
  -- table only -- the sibling `parsed` column already holds the whole transcription, so
  -- the diagnostic discloses strictly less than the row it sits in.
  detail text,

  -- The validated ParsedCisStatement. Amounts are integer pence.
  parsed jsonb,

  -- Which model produced it, so a later behaviour change is attributable.
  model text not null,

  -- { inputTokens, outputTokens } -- cost attribution, no PII.
  usage jsonb,

  parsed_at timestamptz not null default now()
);

create index if not exists parsed_cis_statements_document_id_idx
  on public.parsed_cis_statements (document_id);

create index if not exists parsed_cis_statements_lead_id_idx
  on public.parsed_cis_statements (lead_id);

alter table public.parsed_cis_statements enable row level security;

-- No anon Supabase client exists in this codebase, so these grants are pure surplus
-- attack surface. Same hardening as parsed_statements and the CIS PII tables.
revoke all on public.parsed_cis_statements from anon, authenticated;

comment on table public.parsed_cis_statements is
  'Transcribed CIS payment and deduction statements, one row per file, append-only. '
  'Service-role reads only (RLS on, no policies). Deliberately separate from '
  'parsed_statements -- see the migration header.';
