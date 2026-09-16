-- One row per transaction the CUSTOMER has decided about, replacing the
-- group-keyed answer as the unit of claim truth.
--
-- WHY. The merchant group has been both the classification unit and the answer
-- unit, so one answer disposed of every payment in it. `GroupLines` let a subbie
-- expand a group and LOOK at its ten payments (Aaron's condition, 7 Aug 2026)
-- while being documented as "presentational only, it computes nothing and
-- decides nothing" — so the screen showed the mistake and denied the fix.
--
-- ⛔ THE AI NEVER WRITES HERE. `categorize_proposals` keeps holding what the
-- classifier thinks, per group, and keeps emitting `Proposal`. Display resolves
-- as `disposition ?? group proposal`; a RETURN resolves as `disposition only`.
-- That makes the product's central compliance invariant structural rather than
-- derived:
--
--     a line's own row, where it has one, is what reaches a return.
--
-- ⚠️ AND WHERE IT HAS NONE, THE GROUP'S OWN ANSWER IS INHERITED — this is NOT
-- "no row, no claim", and the shorter sentence that used to sit here said it
-- was. `reconcileGroupLines` (lib/live-questions/apply.ts) fills an undecided
-- line with the group-level answer the customer already gave, because dropping
-- it would make a payment added to an already-answered merchant by a LATER
-- upload vanish from the claim with nothing on screen to say so. The invariant
-- is about AUTHORITY, not presence: nothing the AI thinks reaches a return on
-- its own, and a row here always outranks the group answer it departs from.
-- A future reader who "restores" the older wording reintroduces a silent
-- under-claim.
--
-- A stored `decided_by = 'ai'` would be a row that must never reach a return
-- sitting in the table whose entire meaning is "this reaches a return". There
-- is deliberately no such value.
--
-- Full reasoning in
-- docs/superpowers/specs/2026-09-16-document-review-redesign-design.md §3.

create table if not exists public.transaction_dispositions (
  id uuid primary key default gen_random_uuid(),

  -- ⚠️ NO FOREIGN KEY, matching every other owner column in this family
  -- (vehicles.lead_id, expense_method_locks.lead_id,
  -- live_question_answers.lead_id — see 20260911090000). Two reasons, either
  -- sufficient: history must not be nulled from under us by a delete
  -- elsewhere, and `on delete cascade` into a table carrying a BEFORE DELETE
  -- trigger that raises would make every such lead undeletable, surfacing far
  -- away in whatever finally implements erasure.
  lead_id uuid not null,

  -- WHO decided this. NULL means the holder of the upload token minted for
  -- `lead_id`, with no verified session behind it — the honest reading of what
  -- a token proves. NEVER BACKFILLED: this table is append-only, and stamping a
  -- profile onto a row decided before that identity was proved would be
  -- manufacturing attribution after the fact.
  profile_id uuid null,

  -- The statement batch the line was parsed from. Scopes a re-parse.
  batch_id uuid not null,

  -- `dispositionKeys` (lib/expense-form/scope.ts). Stable across a re-parse and
  -- distinct for two otherwise identical payments in one group.
  line_key text not null,

  -- The group the line belonged to when decided. Denormalised so a bulk write
  -- and a "show me this group" read need no join back through the parse.
  merchant_key text not null,

  -- An ExpenseCategoryId, or NULL for "not for the business". NULL is a
  -- DECISION here, not an absence: absence is the lack of a row.
  category text null,

  -- 0..100. The share of this line that was for work.
  work_use_percent integer not null default 100
    constraint transaction_dispositions_work_use_range
    check (work_use_percent between 0 and 100),

  -- Why it is not claimed, when it is not. Mirrors ExclusionReason.
  exclusion_reason text null,

  -- Which GESTURE produced the row: 'bulk' for a whole-group answer, 'line' for
  -- a single edit in the ledger. The ledger renders three provenance states and
  -- the third — "we suggested" — is the ABSENCE of a row, resolved back to the
  -- proposal. See the note above on why there is no 'ai'.
  decided_by text not null
    constraint transaction_dispositions_decided_by
    check (decided_by in ('bulk', 'line')),

  rule_version text not null,
  decided_at timestamptz not null default now(),

  -- Tie-break for two rows written in the same transaction (a bulk write of a
  -- whole group shares one `decided_at`). Latest-wins reads order by
  -- `decided_at desc, seq desc`, matching live_question_answers.
  -- `not null` omitted deliberately: `bigserial` already expands to
  -- `bigint not null default nextval(...)`, so restating it is redundant.
  seq bigserial,

  -- WHY: `category` and `exclusion_reason` are each meaningful alone — a line
  -- is either filed under a category or excluded with a reason, never both —
  -- but nothing above stops a writer setting both at once. A row that carries
  -- a category AND an exclusion reason is ambiguous about which one a reader
  -- should trust, and `lib/dispositions/claims.ts` currently reads `category`
  -- alone (it has no `exclusionReason` column to check), so such a row would
  -- put an excluded line straight onto a return with nothing failing loudly.
  -- Caught here instead, at the one place both columns are ever written.
  constraint transaction_dispositions_excluded_has_no_category
    check (exclusion_reason is null or category is null)
);

-- The only read shape: this lead's current decision per line, newest first.
create index if not exists transaction_dispositions_lead_line_idx
  on public.transaction_dispositions (lead_id, line_key, decided_at desc, seq desc);

-- The bulk read shape: everything for one group, for the ledger's group filter.
create index if not exists transaction_dispositions_lead_merchant_idx
  on public.transaction_dispositions (lead_id, merchant_key);

-- ⚠️ APPEND-ONLY, same as live_question_answers and expense_method_locks. A
-- customer changing their mind about a claim is history worth keeping: it is
-- what lets us show what was claimed and when it changed. Correcting a line
-- INSERTS; nothing is ever rewritten.
create or replace function public.tg_transaction_dispositions_append_only()
returns trigger
language plpgsql
-- Pinned empty so this function cannot be redirected by a schema shadowing
-- public.* earlier in a caller's search_path. Belt-and-braces here — this is
-- an ordinary invoker-rights function, so nothing runs with elevated
-- privilege — but every sibling append-only trigger function in this family
-- (tg_live_question_answers_append_only, tg_expense_method_locks_append_only)
-- pins it, and this table shouldn't be the one exception a grants audit finds.
set search_path = ''
as $$
begin
  raise exception 'transaction_dispositions is append-only';
end;
$$;

drop trigger if exists tg_transaction_dispositions_append_only
  on public.transaction_dispositions;
create trigger tg_transaction_dispositions_append_only
  before update or delete on public.transaction_dispositions
  for each statement
  execute function public.tg_transaction_dispositions_append_only();

-- RLS on with no policies: every read goes through the service-role client,
-- which bypasses RLS. A policy here would be inert and would look exactly like
-- a control that is not there.
alter table public.transaction_dispositions enable row level security;

-- Belt-and-braces alongside RLS-with-no-policies above, which already
-- default-denies anon/authenticated through PostgREST: matches the explicit
-- revoke every sibling append-only table in this family carries
-- (live_question_answers, expense_method_locks), so a reader auditing grants
-- doesn't find this table the one that relies on RLS alone.
revoke all on public.transaction_dispositions from anon, authenticated;

comment on table public.transaction_dispositions is
  'One row per transaction the customer has decided about, and it outranks the group answer it departs from. A line with no row here inherits its group answer (reconcileGroupLines) rather than being dropped. The AI never writes here - it writes categorize_proposals.';
comment on column public.transaction_dispositions.profile_id is
  'The verified profile that decided this, or NULL when decided by the holder of the upload token for lead_id. Never backfilled — the table is append-only.';
comment on column public.transaction_dispositions.category is
  'ExpenseCategoryId, or NULL meaning the customer said it is not for the business. NULL is a decision; an absent ROW is the absence of one.';
comment on column public.transaction_dispositions.decided_by is
  'Which gesture wrote it: bulk (a whole-group answer) or line (a single ledger edit). There is deliberately no ai value.';
