-- One row per attempt at one pipeline step, and the LOCK that serialises them.
--
-- WHY A LEASE AND NOT A RE-READ. The automatic trigger is a SELF-INVOKING chain, so a
-- duplicated or replayed hop selecting the same step is routine rather than
-- theoretical, and a read-then-decide guard would let both hops transmit a customer's
-- bank statement to a third-party model. The lock is what makes the automatic path
-- safe against itself.
--
-- ⚠️ IT DOES NOT COVER THE ADMIN ROUTES, AND THAT IS DELIBERATE. Only the automatic
-- runner claims a row: lib/bank-statements/pipeline-runner.ts is the ONE caller of
-- claimPipelineStep. The admin parse and categorise routes call runParseFile /
-- runCategorise directly and take no lease, so their read-then-decide guards
-- (already_reconciled, already_categorised) stay exactly as UNLOCKED as they were
-- before this table existed — two admin tabs can still both pass one and both
-- transmit — and an admin clicking parse during an automatic run is NOT excluded.
-- The admin click is the human fallback the whole automatic design leans on; making
-- it take a lease would change that fallback, and was out of scope here. An earlier
-- version of this header (and the design doc's §5) claimed the stronger property.
--
-- WHY THE UNIQUE INDEX IS PARTIAL. A plain unique (batch_id, step, file_index) would
-- make each step claimable exactly ONCE PER BATCH LIFETIME, which silently breaks two
-- paths that work today: the parse route refuses only RECONCILED files, precisely so a
-- failed one can be re-sent, and `force` exists to re-run a reconciled one. Scoping
-- uniqueness to LIVE claims keeps the lock while leaving retries possible.
--
-- WHY THIS TABLE IS NOT APPEND-ONLY, unlike parsed_statements and
-- categorise_proposals. Those record a disclosure that cannot be recalled; forgetting
-- a row would forget that a customer's document was transmitted. A lease is
-- OPERATIONAL STATE — who holds a step right now — and it must be releasable or a
-- crashed runner holds a step forever against every later automatic attempt at it
-- (never against the admin fallback, which takes no lease — see above).
-- The disclosure record is untouched: admin_audit_log, parsed_statements
-- and categorise_proposals all stay append-only and all still log before transmitting.
--
-- So DELETE is blocked outright and UPDATE is permitted on outcome / detail /
-- finished_at ONLY. batch_id, step, file_index and created_at are immutable, so a
-- lease can never be quietly re-pointed at a different batch.
--
-- NO FK on lead_id, matching the sibling tables: history must not become nullable from
-- under us by a delete elsewhere.
--
-- ⚠️ TIMESTAMP NOTE: this migration was specified as 20260903120000 in the design
-- doc, but that exact timestamp was already claimed on quibo-test by the
-- leads_declared_monthly_pay migration (PR #473, merged ahead of this branch). Bumped
-- to 20260903120001 to avoid a filename/version collision; no other change from the
-- design.

create table if not exists public.bank_statement_pipeline_steps (
  id          uuid primary key default gen_random_uuid(),

  -- The bank_statement_uploads row. That row IS the batch; there is no batch table.
  batch_id    uuid not null,

  -- Denormalised, no FK. Nullable because BatchRow.leadId is.
  lead_id     uuid,

  -- 'parse' | 'categorise'. NO CHECK CONSTRAINT, deliberately and for the same reason
  -- parsed_statements.recon_code has none: a vocabulary drift would take the pipeline
  -- down, and the TypeScript union is the source of truth.
  step        text not null,

  -- Which file, for a parse. -1 for a batch-wide step (categorise).
  --
  -- ⚠️ NOT NULLABLE, and -1 rather than NULL is the whole point: Postgres treats NULLs
  -- as DISTINCT in a unique index, so a nullable column would let every batch-wide
  -- claim succeed and the lock would silently do nothing for exactly the step that is
  -- batch-wide.
  file_index  integer not null,

  -- Trampoline hop that claimed it. Bounds a mutating loop that keeps selecting NEW
  -- steps, which the unique index alone cannot catch.
  hop         integer not null,

  -- 'claimed' | 'succeeded' | 'failed' | 'expired'. No CHECK, as above.
  outcome     text not null default 'claimed',

  -- Short operator-facing cause. NEVER a transcribed figure, merchant key or amount.
  detail      text,

  created_at  timestamptz not null default now(),
  finished_at timestamptz
);

-- THE LOCK. One live claim per (batch, step, file).
create unique index if not exists bank_statement_pipeline_steps_live_claim_idx
  on public.bank_statement_pipeline_steps (batch_id, step, file_index)
  where outcome = 'claimed';

create index if not exists bank_statement_pipeline_steps_batch_id_idx
  on public.bank_statement_pipeline_steps (batch_id);

-- Serves both daily ceilings, which are rolling-window counts over created_at.
create index if not exists bank_statement_pipeline_steps_created_at_idx
  on public.bank_statement_pipeline_steps (created_at desc);

create index if not exists bank_statement_pipeline_steps_lead_id_idx
  on public.bank_statement_pipeline_steps (lead_id);

alter table public.bank_statement_pipeline_steps enable row level security;

-- No anon Supabase client exists in this codebase, so these grants are pure surplus
-- attack surface. Same hardening as parsed_statements and categorise_proposals.
revoke all on public.bank_statement_pipeline_steps from anon, authenticated;

-- Row-level, not per-statement, because it compares OLD and NEW.
create or replace function public.tg_bank_statement_pipeline_steps_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'bank_statement_pipeline_steps rows are not deletable';
  end if;
  if new.batch_id   is distinct from old.batch_id
     or new.lead_id    is distinct from old.lead_id
     or new.step       is distinct from old.step
     or new.file_index is distinct from old.file_index
     or new.hop        is distinct from old.hop
     or new.created_at is distinct from old.created_at then
    raise exception 'only outcome, detail and finished_at may be updated';
  end if;
  return new;
end;
$$;

drop trigger if exists bank_statement_pipeline_steps_guard
  on public.bank_statement_pipeline_steps;
create trigger bank_statement_pipeline_steps_guard
  before update or delete on public.bank_statement_pipeline_steps
  for each row execute function public.tg_bank_statement_pipeline_steps_guard();

revoke all on function public.tg_bank_statement_pipeline_steps_guard()
  from anon, authenticated;

comment on table public.bank_statement_pipeline_steps is
  'One row per attempt at one automatic pipeline step, and the lease that serialises '
  'them. NOT append-only — a lease is operational state, and the disclosure record '
  'stays in admin_audit_log / parsed_statements / categorise_proposals. See '
  'docs/superpowers/specs/2026-09-03-auto-parse-categorise-trigger-design.md.';
