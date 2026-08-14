-- Categorise proposals — the output of the AI categorise transport.
--
-- ONE ROW PER MERCHANT GROUP, not per batch. The classification unit is the
-- merchant group (see lib/expense-categorise/merchant.ts), the customer confirms
-- one group at a time, and a partial batch is a real state: most merchants place
-- and a handful come back unknown. A batch-level row would collapse that into one
-- opaque blob and force a full re-transmission to fix one merchant.
--
-- `unplaceable` AND `never_allowable` ARE STORED, not discarded. Both are
-- findings. An unplaceable merchant becomes a question the customer answers, and a
-- deny-list match is the record of WHY spend was refused — which the backup pack
-- has to be able to show for an HMRC enquiry.
--
-- NO AMOUNT IS STORED HERE. The amounts live in parsed_statements alongside the
-- transactions they came from; duplicating them would double the retention surface
-- of the most sensitive field for no new answer. `merchant_key` is transcribed
-- narrative, which is why this table carries the same revokes as its siblings.
--
-- THE RAW MODEL TEXT IS NOT STORED, matching parsed_statements: the validated
-- structure plus the outcome answers every question it would.
--
-- Same posture as every other table here: RLS on with NO policies and the
-- PostgREST grants revoked, so the service-role client on the server is the only
-- reader. Append-only, like admin_audit_log and parsed_statements — a re-run
-- writes NEW rows, so the history of what was sent and what came back stays
-- intact.
--
-- No FK on lead_id, following admin_audit_log: history should not be nullable
-- from under us by a delete elsewhere.

create table if not exists public.categorise_proposals (
  id uuid primary key default gen_random_uuid(),

  -- The bank_statement_uploads batch these groups were derived from.
  batch_id uuid not null,

  -- Denormalised for querying by lead without a join. No FK, deliberately.
  lead_id uuid,

  -- Which tax year this proposal belongs to, e.g. '2025/26'. NOT NULL: a subbie
  -- can claim four years back and the UI never displays the year, so a proposal
  -- stamped with a guessed year is an invisible misattribution. The route refuses
  -- when the lead has no tax year rather than defaulting.
  tax_year text not null,

  -- The normalised merchant key (lib/expense-categorise/merchant.ts). Transcribed
  -- customer narrative — never copy this into admin_audit_log.metadata.
  merchant_key text not null,

  -- Which ProposalOutcome kind came back. No CHECK constraint: a vocabulary drift
  -- here would take the categorise route down, and the TS union in
  -- lib/expense-categorise/types.ts is the source of truth. Same reasoning as
  -- parsed_statements.recon_code.
  outcome text not null,

  -- The proposed ExpenseCategoryId. Null for unplaceable and never_allowable.
  category text,

  -- high | medium | low. Null unless outcome = 'proposed'.
  confidence text,

  -- The model's one customer-safe sentence. Null for never_allowable, which
  -- carries `matched` instead.
  reason text,

  -- The NEVER_ALLOWABLE entry that matched. Null unless outcome =
  -- 'never_allowable'. Regulated content, so the specific entry is the record of
  -- which rule fired.
  matched text,

  -- Which model produced it, so a later behaviour change is attributable.
  model text not null,

  -- { inputTokens, outputTokens } — cost attribution, no PII.
  usage jsonb,

  proposed_at timestamptz not null default now()
);

create index if not exists categorise_proposals_batch_id_idx
  on public.categorise_proposals (batch_id);

create index if not exists categorise_proposals_lead_id_idx
  on public.categorise_proposals (lead_id);

alter table public.categorise_proposals enable row level security;

-- No anon Supabase client exists in this codebase, so these grants are pure
-- surplus attack surface. Same hardening as parsed_statements.
revoke all on public.categorise_proposals from anon, authenticated;

-- Append-only. The service role bypasses RLS, so without this trigger the record
-- of what was sent to a third-party processor could be rewritten after the fact.
-- No SECURITY DEFINER: the function touches no table and needs no elevated
-- privilege to raise, matching tg_parsed_statements_append_only.
create or replace function public.tg_categorise_proposals_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'categorise_proposals is append-only (attempted %)', tg_op;
end;
$$;

drop trigger if exists categorise_proposals_append_only on public.categorise_proposals;
create trigger categorise_proposals_append_only
  before update or delete on public.categorise_proposals
  for each statement execute function public.tg_categorise_proposals_append_only();

revoke all on function public.tg_categorise_proposals_append_only() from anon, authenticated;

comment on table public.categorise_proposals is
  'One row per merchant group per categorise attempt. Append-only. See .claude/rules/document-intake.md.';
