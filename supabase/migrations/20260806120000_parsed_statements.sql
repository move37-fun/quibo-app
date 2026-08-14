-- Parsed bank statements — the output of the AI parse transport.
--
-- ONE ROW PER FILE, not per batch. A batch can be partial: three statements
-- reconcile and one fails, and the per-file row is what tells an operator WHICH
-- one and WHY. A batch-level row would collapse that into a single opaque failure
-- and force a re-parse of the files that were fine.
--
-- FAILURES ARE STORED, WITH THEIR CODE. A failed reconciliation is a finding, not
-- an absence: the discrepancy is very often the missing transaction's exact value,
-- which is what lets someone find it. Discarding it would make a failed parse
-- indistinguishable from one never attempted.
--
-- THE RAW MODEL TEXT IS NOT STORED. It is the same financial data in a second
-- shape; the validated structure plus the recon code answers every question it
-- would, without doubling the retention surface.
--
-- Same posture as every other table here: RLS on with NO policies and the
-- PostgREST grants revoked, so the service-role client on the server is the only
-- reader. Append-only, like admin_audit_log — a re-parse writes a NEW row, so the
-- history of what was sent and what came back stays intact.
--
-- No FK on lead_id, following admin_audit_log: history should not be nullable from
-- under us by a delete elsewhere.

create table if not exists public.parsed_statements (
  id uuid primary key default gen_random_uuid(),

  -- The bank_statement_uploads batch this file belongs to.
  batch_id uuid not null,

  -- Denormalised for querying by lead without a join. No FK, deliberately.
  lead_id uuid,

  -- Which object in the private `bank-statements` bucket this row describes.
  file_path text not null,

  -- 'reconciled' = passed its own balance gate; 'failed' = did not.
  outcome text not null check (outcome in ('reconciled', 'failed')),

  -- The BankReconCode when failed (balance_mismatch | declared_unreadable |
  -- missing_balances), or a transport-stage reason. Null when reconciled.
  -- No CHECK constraint: a vocabulary drift here would take the parse route down,
  -- and the TS union in lib/statement-parse/types.ts is the source of truth.
  recon_code text,

  -- Operator-facing diagnostic. NEVER contains file contents or a transcribed figure.
  detail text,

  -- The validated ParsedBankStatement. Amounts are integer pence.
  parsed jsonb,

  -- Which model actually produced it, so a later behaviour change is attributable.
  model text not null,

  -- { inputTokens, outputTokens } — cost attribution, no PII.
  usage jsonb,

  parsed_at timestamptz not null default now()
);

create index if not exists parsed_statements_batch_id_idx
  on public.parsed_statements (batch_id);

create index if not exists parsed_statements_lead_id_idx
  on public.parsed_statements (lead_id);

alter table public.parsed_statements enable row level security;

-- No anon Supabase client exists in this codebase, so these grants are pure surplus
-- attack surface. Same hardening as admin_audit_log and the CIS PII tables.
revoke all on public.parsed_statements from anon, authenticated;

-- Append-only. The service role bypasses RLS, so without this trigger the record of
-- what was sent to a third-party processor could be rewritten after the fact.
-- No SECURITY DEFINER: the function touches no table and needs no elevated privilege
-- to raise, matching tg_admin_audit_log_append_only and tg_lead_import_batches_append_only.
create or replace function public.tg_parsed_statements_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'parsed_statements is append-only (attempted %)', tg_op;
end;
$$;

drop trigger if exists parsed_statements_append_only on public.parsed_statements;
create trigger parsed_statements_append_only
  before update or delete on public.parsed_statements
  for each statement execute function public.tg_parsed_statements_append_only();

revoke all on function public.tg_parsed_statements_append_only() from anon, authenticated;

-- Audit vocabulary: 'statements_parsed' joins the AuditAction union in
-- lib/admin/audit.ts. Recorded because it is the moment a customer's financial
-- document leaves this system for a third-party processor — a larger event than a
-- staff member reading one, which is already logged as file_opened.
comment on table public.parsed_statements is
  'One row per parsed statement file. Append-only. See .claude/rules/document-intake.md.';
